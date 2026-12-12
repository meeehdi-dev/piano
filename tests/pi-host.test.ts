import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM, no types
import { compact } from '../pi-host/host.mjs'

const HOST = join(__dirname, '../pi-host/host.mjs')
const FAKE = join(__dirname, 'fixtures/fake-pi.mjs')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 4000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await sleep(10)
  }
}

describe('compact', () => {
  const as = { type: 'agent_start' }
  const ast = { type: 'message_start', message: { role: 'assistant' } }
  const q1 = { type: 'queue_update', n: 1 },
    q2 = { type: 'queue_update', n: 2 }
  const ui = { type: 'extension_ui_request', id: 'u1' },
    ui2 = { type: 'extension_ui_request', id: 'u2' }
  it('response is not stored', () => expect(compact([as], { type: 'response' })).toEqual([as]))
  it('agent_start / agent_settled reset', () => {
    expect(compact([ui, q1], as)).toEqual([as])
    expect(compact([as, ast], { type: 'agent_settled' })).toEqual([{ type: 'agent_settled' }])
  })
  it('assistant message_start keeps agent_start, latest queue_update, unanswered ui', () => {
    const d = { type: 'message_update' }
    expect(compact([as, d, q1, ui, d], ast)).toEqual([as, q1, ui, ast])
    expect(compact([as, q1, q2], ast)).toEqual([as, q2, ast])
  })
  it('user message_start is a plain push', () => {
    const u = { type: 'message_start', message: { role: 'user' } }
    expect(compact([as], u)).toEqual([as, u])
  })
  it('extension_ui_response removes its request and is not stored', () => {
    expect(compact([as, ui, ui2], { type: 'extension_ui_response', id: 'u1' })).toEqual([as, ui2])
  })
  it('queue_update replaces older', () => expect(compact([as, q1, ui], q2)).toEqual([as, ui, q2]))
  describe.each([
    ['setStatus', 'statusKey', 'statusText'],
    ['setWidget', 'widgetKey', 'widgetLines'],
  ])('%s', (method, key, val) => {
    const r = (k: string, v?: string) => ({
      type: 'extension_ui_request',
      id: `${k}${v}`,
      method,
      [key]: k,
      ...(v ? { [val]: v } : {}),
    })
    const settled = { type: 'agent_settled' }
    it('survives resets', () => {
      expect(compact([as, r('a', 'x'), ui], settled)).toEqual([r('a', 'x'), settled])
      expect(compact([r('a', 'x'), as], ast)).toEqual([r('a', 'x'), as, ast])
    })
    it('later set or clear replaces, other key kept', () => {
      expect(compact([r('a', 'x'), r('b', 'y'), r('a', 'z')], settled)).toEqual([r('a', 'z'), r('b', 'y'), settled])
      expect(compact([r('a', 'x'), r('b', 'y'), r('a')], as)).toEqual([r('a'), r('b', 'y'), as])
    })
  })
  it('other events append', () => expect(compact([as], { type: 'x' })).toEqual([as, { type: 'x' }]))
})

let hosts: ChildProcess[] = []
afterEach(() => {
  for (const h of hosts) h.kill('SIGKILL')
  hosts = []
})

const rig = (extra: string[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'ph-'))
  const socket = join(dir, 's')
  const logFile = join(dir, 'log')
  const host = spawn(process.execPath, [HOST, '--socket', socket, '--pi-bin', FAKE, '--log', logFile, ...extra], {
    stdio: 'ignore',
  })
  hosts.push(host)
  const exited = new Promise<number | null>((r) => host.on('exit', (c) => r(c)))
  return { dir, socket, logFile, host, exited }
}

const connect = async (socket: string) => {
  let s!: net.Socket
  for (let i = 0; i < 100; i++) {
    try {
      s = await new Promise<net.Socket>((res, rej) => {
        const c = net.connect(socket)
        c.once('connect', () => res(c))
        c.once('error', rej)
      })
      break
    } catch {
      await sleep(20)
    }
  }
  if (!s) throw new Error('no connect')
  const msgs: any[] = []
  let buf = ''
  s.setEncoding('utf8')
  s.on('data', (d: string) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) !== -1) {
      msgs.push(JSON.parse(buf.slice(0, i)))
      buf = buf.slice(i + 1)
    }
  })
  const closed = new Promise<void>((r) => s.on('close', () => r()))
  const send = (o: unknown) => s.write(JSON.stringify(o) + '\n')
  return { s, msgs, send, closed, find: (f: (m: any) => boolean) => until(() => msgs.some(f)).then(() => msgs.find(f)) }
}

const hello = async (socket: string) => {
  const c = await connect(socket)
  c.send({ type: '__host', op: 'hello', proto: 1 })
  const h = await c.find((m) => m.op === 'hello')
  return { ...c, h }
}

const spawnMsg = (dir: string, extra: object = {}) => ({
  type: '__host',
  op: 'spawn',
  args: ['--mode', 'rpc'],
  cwd: dir,
  env: { ...process.env, FAKE_PI_DIR: dir },
  meta: { a: 1 },
  ...extra,
})
const prompt = (message: string) => ({ id: 'p1', type: 'prompt', message })

describe('pi-host', () => {
  it('socket is 0600, hello reports version', async () => {
    const { socket } = rig()
    const c = await hello(socket)
    expect(statSync(socket).mode & 0o777).toBe(0o600)
    expect(c.h.version).toMatch(/^[0-9a-f]{40}$/)
    expect(c.h.children).toEqual([])
  })

  it('detach, hello lists running child, attach replays, abort settles', async () => {
    const { socket, dir } = rig()
    const a = await connect(socket)
    a.send(spawnMsg(dir))
    const sp = await a.find((m) => m.op === 'spawned')
    a.send(prompt('hold'))
    await a.find((m) => m.type === 'message_update')
    a.s.destroy()
    const b = await hello(socket)
    await until(() => true)
    expect(b.h.children).toHaveLength(1)
    expect(b.h.children[0]).toMatchObject({ id: sp.id, pid: sp.pid, meta: { a: 1 }, running: true })
    const c = await connect(socket)
    c.send({ type: '__host', op: 'attach', id: sp.id })
    await c.find((m) => m.op === 'attached')
    await c.find((m) => m.type === 'agent_start')
    await c.find((m) => m.assistantMessageEvent?.delta === 'a\u2028b')
    c.send({ id: 'a1', type: 'abort' })
    await c.find((m) => m.type === 'agent_settled')
    c.send({ type: '__host', op: 'close', termMs: 500 })
    await c.find((m) => m.op === 'exit')
    await c.closed
  })

  it('attach to unknown id errors and closes', async () => {
    const { socket } = rig()
    const c = await connect(socket)
    c.send({ type: '__host', op: 'attach', id: 'nope' })
    await c.find((m) => m.op === 'error')
    await c.closed
  })

  it('a second attach detaches the first', async () => {
    const { socket, dir } = rig()
    const a = await connect(socket)
    a.send(spawnMsg(dir))
    const sp = await a.find((m) => m.op === 'spawned')
    const b = await connect(socket)
    b.send({ type: '__host', op: 'attach', id: sp.id })
    await b.find((m) => m.op === 'attached')
    await a.closed
    b.send({ type: '__host', op: 'close', termMs: 500 })
    await b.find((m) => m.op === 'exit')
  })

  it('spawn cannot choose the binary', async () => {
    const { socket, dir } = rig()
    const c = await connect(socket)
    c.send(spawnMsg(dir, { bin: '/bin/false', piBin: '/bin/false', command: '/bin/false' }))
    await c.find((m) => m.op === 'spawned')
    c.send({ id: 'g', type: 'get_state' })
    const r = await c.find((m) => m.type === 'response' && m.id === 'g')
    expect(r.success).toBe(true) // fake pi answered, not /bin/false
  })

  it('retire with no children exits', async () => {
    const { socket, exited } = rig()
    const c = await hello(socket)
    c.send({ type: '__host', op: 'retire' })
    expect(await exited).toBe(0)
  })

  it('retire waits for children', async () => {
    const { socket, dir, host } = rig()
    const a = await connect(socket)
    a.send(spawnMsg(dir))
    await a.find((m) => m.op === 'spawned')
    const b = await hello(socket)
    b.send({ type: '__host', op: 'retire' })
    await sleep(200)
    expect(host.exitCode).toBeNull()
    a.send({ type: '__host', op: 'close', termMs: 500 })
    await a.find((m) => m.op === 'exit')
    await until(() => host.exitCode !== null)
  })

  it('reaper closes an unattached idle child, then idle exit', async () => {
    const { socket, dir, exited } = rig(['--orphan-ms', '200', '--idle-exit-ms', '400'])
    const a = await connect(socket)
    a.send(spawnMsg(dir))
    await a.find((m) => m.op === 'spawned')
    a.s.destroy()
    expect(await exited).toBe(0)
    expect(readFileSync(join(dir, 'log'), 'utf8')).toMatch(/reap c1/)
  })

  it('idle exit with no children', async () => {
    const { exited } = rig(['--idle-exit-ms', '200'])
    expect(await exited).toBe(0)
  })

  it('exits 0 when another host is alive', async () => {
    const r = rig()
    await hello(r.socket)
    const second = spawn(process.execPath, [HOST, '--socket', r.socket, '--pi-bin', FAKE, '--log', r.logFile], {
      stdio: 'ignore',
    })
    hosts.push(second)
    expect(await new Promise((res) => second.on('exit', res))).toBe(0)
  })
})
