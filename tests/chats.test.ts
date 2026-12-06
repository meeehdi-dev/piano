import { Effect, Fiber, Stream } from 'effect'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatUpdate } from '../shared/types/chat'
import { computeStatus, makeChats } from '../server/services/Chats'
import { makeDb, migrate } from '../server/services/Db'
import { makeHerdr } from '../server/services/Herdr'
import { makePi, type PiApi } from '../server/services/Pi'
import { makeProjects } from '../server/services/Projects'
import { Sessions } from '../server/services/Sessions'
import { sessionDirName } from '../server/utils/sessionFile'

const FAKE_PI = resolve(__dirname, 'fixtures/fake-pi.mjs')
const FAKE_HERDR = resolve(__dirname, 'fixtures/fake-herdr.mjs')
chmodSync(FAKE_PI, 0o755); chmodSync(FAKE_HERDR, 0o755)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(10) } }
const fail = async <A, E>(e: Effect.Effect<A, E, never>) => (await Effect.runPromise(Effect.flip(e))) as any

const UP = { sessions: [{ default: true, name: 'default', running: true }] }
const DOWN = { sessions: [{ default: true, name: 'default', running: false }] }
const agentList = (file?: string, status = 'idle') => ({ out: { result: { agents: file
  ? [{ agent: 'pi', agent_session: { value: file }, agent_status: status, pane_id: 'w1:p1', workspace_id: 'w1' }] : [] } } })

const line = (o: object) => JSON.stringify(o) + '\n'
const header = (id: string, cwd: string) => line({ type: 'session', version: 3, id, timestamp: '2026-01-01T10:00:00.000Z', cwd })
const user = (id: string, parent: string | null, text: string) => line({ type: 'message', id, parentId: parent, timestamp: '2026-01-01T10:00:01.000Z', message: { role: 'user', content: text } })
const asst = (id: string, parent: string, text: string, at = '2026-01-01T10:00:02.000Z') => line({ type: 'message', id, parentId: parent, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }], provider: 'p', model: 'm', stopReason: 'stop' } })

const rig = (opts: { herdr?: Record<string, unknown>; spyPi?: (pi: PiApi) => PiApi } = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'piano-chats-')))
  const root = join(dir, 'sessions'); const chatsCwd = join(dir, 'chats'); const other = join(dir, 'other')
  for (const d of [root, chatsCwd, other]) mkdirSync(d, { recursive: true })
  const piLog = join(dir, 'pi.log'); const hLog = join(dir, 'h.log'); const hScript = join(dir, 'h.json')
  writeFileSync(piLog, ''); writeFileSync(hLog, '')
  const setHerdr = (s: Record<string, unknown>) => writeFileSync(hScript, JSON.stringify({ 'session list': { out: UP }, 'agent list': agentList(), ...s }))
  setHerdr(opts.herdr ?? {})
  process.env.FAKE_HERDR_LOG = hLog; process.env.FAKE_HERDR_SCRIPT = hScript

  const raw = new DatabaseSync(':memory:'); raw.exec('PRAGMA foreign_keys = ON'); migrate(raw)
  const db = makeDb(raw)
  const herdr = makeHerdr(FAKE_HERDR)
  let pi = makePi({
    piBin: FAKE_PI, agentDir: dir, idleMs: 60_000,
    env: { ...process.env, FAKE_PI_LOG: piLog, FAKE_PI_DIR: dir },
    trust: { check: async (c) => ({ required: false, cwd: c }), approveFlag: () => undefined },
  })
  if (opts.spyPi) pi = opts.spyPi(pi)
  const projects = makeProjects(db, herdr)
  const trash = join(dir, 'trash'); mkdirSync(trash)
  const trashBin = join(dir, 'trash.sh')
  writeFileSync(trashBin, `#!/bin/sh\nmv "$1" "${trash}/"\n`); chmodSync(trashBin, 0o755)
  const sessions = Effect.runSync(Effect.gen(function*() { return yield* Sessions }).pipe(Effect.provide(Sessions.layerWith(root))))
  const chats = makeChats({ db, sessions, pi, herdr, projects, chatsCwd, trashBin })

  const chatFile = (id: string, body: string, cwd = chatsCwd) => {
    const d = join(root, sessionDirName(cwd)); mkdirSync(d, { recursive: true })
    const f = join(d, `2026-01-01T10-00-00-000Z_${id}.jsonl`)
    writeFileSync(f, header(id, cwd) + body)
    return f
  }
  const piLogs = () => readFileSync(piLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const hCalls = () => readFileSync(hLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { args: string[] }).args)
  return { dir, chatsCwd, other, raw, pi, chats, setHerdr, chatFile, piLogs, hCalls, trash, close: () => pi.closeAll() }
}
afterEach(() => { delete process.env.FAKE_HERDR_LOG; delete process.env.FAKE_HERDR_SCRIPT })

const ID = 'chat-1'
const BASIC = user('u1', null, 'hello') + asst('a1', 'u1', 'hi there')
const body = (text: string, requestId = Math.random().toString(36)) => ({ text, requestId })

describe('computeStatus', () => {
  it('blocked > running > done > idle', () => {
    expect(computeStatus({ running: true, blocked: true })).toBe('blocked')
    expect(computeStatus({ running: true, blocked: false, lastAssistantAt: 5, seenAt: 1 })).toBe('running')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5, seenAt: 1 })).toBe('done')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5, seenAt: 5 })).toBe('idle')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5 })).toBe('idle')
    expect(computeStatus({ running: false, blocked: false })).toBe('idle')
  })
})

describe('Chats: ownership', () => {
  it('terminal-owned → read-only detail and 409 on send/patch/delete/open; abort never asks herdr and is a no-op', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    r.setHerdr({ 'agent list': agentList(file, 'working') })
    const d = await Effect.runPromise(r.chats.get(ID))
    expect(d).toMatchObject({ owner: 'terminal', terminal: { workspaceId: 'w1', paneId: 'w1:p1' }, title: 'hello' })
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('running') // herdr working
    r.setHerdr({ 'agent list': agentList(file, 'blocked') })
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('blocked')
    for (const e of [r.chats.send(ID, body('x')), r.chats.patch(ID, { provider: 'claude-code', modelId: 'claude-opus-5-5' }), r.chats.remove(ID), r.chats.openInTerminal(ID)]) {
      expect((await fail(e))._tag).toBe('Conflict')
    }
    expect(await Effect.runPromise(r.chats.abort(ID))).toEqual({ cleared: [] })
    expect(existsSync(file)).toBe(true)
    expect(r.piLogs().filter((l) => l.kind === 'cmd' && l.type !== 'get_available_models' && l.type !== 'get_state')).toEqual([]) // never prompted or changed
    expect(r.piLogs().filter((l) => l.kind === 'start' && l.argv.includes('--session'))).toEqual([]) // never resumed the session
  })

  it('herdr offline → send refused, nothing spawned', async () => {
    const r = rig({ herdr: { 'agent list': { err: 'failed to connect to herdr socket', code: 1 } } })
    r.chatFile(ID, BASIC)
    expect((await fail(r.chats.send(ID, body('x'))))._tag).toBe('HerdrOffline')
    expect((await Effect.runPromise(r.chats.get(ID))).owner).toBeNull()
    expect(r.piLogs()).toEqual([])
  })

  it('unknown or unsafe id → NotFound', async () => {
    const r = rig()
    expect((await fail(r.chats.get('nope')))._tag).toBe('NotFound')
    expect((await fail(r.chats.get('../x')))._tag).toBe('NotFound')
  })
})

describe('Chats: create', () => {
  it('rejects a cwd outside the chats folder and projects (400); accepts a project repo', async () => {
    const r = rig()
    expect((await fail(r.chats.create({ text: 'hi', cwd: r.other })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: 'hi', cwd: 'rel' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: '  ' })))._tag).toBe('BadRequest')
    r.raw.prepare("INSERT INTO project (id, name, created_at, updated_at) VALUES ('p1','P',1,1)").run()
    r.raw.prepare("INSERT INTO project_repo (project_id, path, position) VALUES ('p1', ?, 0)").run(r.other)
    r.setHerdr({ 'worktree list': { out: { result: { worktrees: [] } } } })
    const { id } = await Effect.runPromise(r.chats.create({ text: 'hi', cwd: r.other }))
    expect(r.piLogs().find((l) => l.kind === 'start').cwd).toBe(r.other)
    expect((await Effect.runPromise(r.chats.get(id))).project).toEqual({ id: 'p1', name: 'P' })
    await r.close()
  })

  it('creates in the chats cwd, lists it before pi writes the file, sets the picked model', async () => {
    const r = rig()
    const { id } = await Effect.runPromise(r.chats.create({ text: 'first message', model: { provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'high' } }))
    expect(id).toBe('sid-1')
    const cmds = r.piLogs().filter((l) => l.kind === 'cmd').map((l) => l.type)
    expect(cmds.indexOf('set_model')).toBeLessThan(cmds.indexOf('prompt'))
    expect(r.piLogs().find((l) => l.kind === 'start').argv).not.toContain('--session')
    expect(await Effect.runPromise(r.chats.list())).toMatchObject([{ id, title: 'first message', status: 'running' }])
    expect(await Effect.runPromise(r.chats.get(id))).toMatchObject({ owner: 'piano', cwd: r.chatsCwd, title: 'first message' })
    await r.close()
  })

  it('trust needed → TrustRequired (409 code), nothing spawned', async () => {
    const r = rig()
    const p = makePi({ piBin: FAKE_PI, agentDir: r.dir, env: { ...process.env, FAKE_PI_LOG: join(r.dir, 'pi.log') }, trust: { check: async (c) => ({ required: true, cwd: c }), approveFlag: () => undefined } })
    const chats = makeChats({ db: makeDb(r.raw), sessions: Effect.runSync(Effect.gen(function*() { return yield* Sessions }).pipe(Effect.provide(Sessions.layerWith(join(r.dir, 'sessions'))))), pi: p, herdr: makeHerdr(FAKE_HERDR), projects: makeProjects(makeDb(r.raw), makeHerdr(FAKE_HERDR)), chatsCwd: r.chatsCwd })
    const e = await fail(chats.create({ text: 'hi' }))
    expect(e).toMatchObject({ _tag: 'TrustRequired', cwd: r.chatsCwd })
    expect(r.piLogs()).toEqual([])
  })
})

describe('Chats: messages', () => {
  it('idle → started; running → prompt with streamingBehavior steer; abort clears queue first and returns texts', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect(await Effect.runPromise(r.chats.send(ID, body('hold please')))).toEqual({ disposition: 'started' })
    expect((await Effect.runPromise(r.chats.get(ID))).owner).toBe('piano')
    expect(await Effect.runPromise(r.chats.send(ID, body('second')))).toEqual({ disposition: 'queued' })
    const prompts = r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'prompt')
    expect(prompts[0].streamingBehavior).toBeUndefined()
    expect(prompts[1].streamingBehavior).toBe('steer')
    expect(await Effect.runPromise(r.chats.abort(ID))).toEqual({ cleared: ['second'] })
    const order = r.piLogs().filter((l) => l.kind === 'cmd').map((l) => l.type)
    expect(order.indexOf('clear_queue')).toBeLessThan(order.indexOf('abort'))
    await r.close()
  })

  it('a retried requestId does not prompt twice', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    const b = body('hello', 'req-1')
    await Effect.runPromise(r.chats.send(ID, b)); await Effect.runPromise(r.chats.send(ID, b))
    expect(r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'prompt')).toHaveLength(1)
    await r.close()
  })

  it('foreign append between prompts → process closed and respawned', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC + line({ type: 'session_info', id: 'n1', parentId: 'a1', timestamp: '2026-01-01T10:00:03.000Z', name: 'named' }))
    await Effect.runPromise(r.chats.send(ID, body('one')))
    await until(() => r.piLogs().some((l) => l.kind === 'cmd') && !readFileSync(file, 'utf8').includes('zzz'))
    await until(() => (r.pi.live(file).status === 'idle'))
    await sleep(100) // settle handler records the size
    await Effect.runPromise(r.chats.send(ID, body('two')))
    expect(r.piLogs().filter((l) => l.kind === 'start')).toHaveLength(1) // our own writes: no respawn
    await until(() => r.pi.live(file).status === 'idle'); await sleep(100)
    appendFileSync(file, user('zzz', 'n1', 'from the terminal'))
    await Effect.runPromise(r.chats.send(ID, body('three')))
    expect(r.piLogs().filter((l) => l.kind === 'start')).toHaveLength(2)
    await r.close()
  })
})

describe('Chats: model patch, seen, dialog', () => {
  it('patch sets model then thinking; validates against pi models', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect((await fail(r.chats.patch(ID, { provider: 'x', modelId: 'y' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.patch(ID, { provider: 'claude-code', modelId: 'claude-haiku-4-5', thinkingLevel: 'high' })))._tag).toBe('BadRequest')
    await Effect.runPromise(r.chats.patch(ID, { provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'high' }))
    const cmds = r.piLogs().filter((l) => l.kind === 'cmd')
    expect(cmds.find((c) => c.type === 'set_model')).toMatchObject({ provider: 'claude-code', modelId: 'claude-opus-5-5' })
    expect(cmds.find((c) => c.type === 'set_thinking_level').level).toBe('high')
    await r.close()
  })

  it('seen flips done → idle', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    r.raw.prepare('INSERT INTO session_seen VALUES (?, ?)').run(ID, 1) // before the 2026 reply
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('done')
    await Effect.runPromise(r.chats.seen(ID))
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('idle')
  })

  it('dialog → blocked status; answer resumes', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('dialog')))
    await until(() => !!r.pi.live(readdirFile(r)).dialog)
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('blocked')
    await Effect.runPromise(r.chats.answerUi(ID, { requestId: 'ui1', value: 'Allow' }))
    expect((await fail(r.chats.answerUi(ID, { requestId: 'ui1', value: 'Allow' })))._tag).toBe('Conflict')
    await r.close()
  })
})
const readdirFile = (r: ReturnType<typeof rig>) =>
  join(r.dir, 'sessions', sessionDirName(r.chatsCwd), `2026-01-01T10-00-00-000Z_${ID}.jsonl`)

describe('Chats: auto title', () => {
  const run = async (body: string, second = false) => {
    const calls: string[] = []
    const r = rig({ spyPi: (pi) => ({ ...pi, autoTitle: async (a) => { calls.push(a.user + '|' + a.reply); return 'T' } }) as PiApi })
    r.chatFile(ID, body)
    await Effect.runPromise(r.chats.send(ID, body_('go')))
    await until(() => r.pi.live(readdirFile(r)).status === 'idle' && r.piLogs().length > 0); await sleep(300)
    if (second) { await Effect.runPromise(r.chats.send(ID, body_('again'))); await sleep(500) }
    await r.close()
    return calls
  }
  const body_ = (t: string) => body(t)

  it('once after the first settled run; never again', async () => {
    expect(await run(BASIC, true)).toEqual(['hello|hi there'])
  })
  it('never over a user name', async () => {
    expect(await run(BASIC + line({ type: 'session_info', id: 'n1', parentId: 'a1', timestamp: '2026-01-01T10:00:03.000Z', name: 'mine' }))).toEqual([])
  })
})

describe('Chats: delete + open in terminal', () => {
  it('delete moves the file to the trash and forgets seen; not when piano holds it', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.seen(ID))
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect((await fail(r.chats.remove(ID)))._tag).toBe('Conflict')
    expect(existsSync(file)).toBe(true)
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await r.pi.release(file)
    await until(() => !r.pi.has(file))
    await Effect.runPromise(r.chats.remove(ID))
    expect(existsSync(file)).toBe(false)
    expect(existsSync(join(r.trash, file.split('/').pop()!))).toBe(true)
    expect(r.raw.prepare('SELECT 1 FROM session_seen WHERE session_id = ?').get(ID)).toBeUndefined()
    expect((await fail(r.chats.get(ID)))._tag).toBe('NotFound')
  })

  it('open-in-terminal: workspace + tab (--no-focus) + pane run, then focus; 409 while piano holds a process', async () => {
    const r = rig({ herdr: {
      'workspace list': { out: { result: { workspaces: [] } } },
      'workspace create': { out: { result: { workspace: { workspace_id: 'w9' } } } },
      'tab create': { out: { result: { tab: { tab_id: 'w9:t1' }, root_pane: { pane_id: 'w9:p1' } } } },
      'pane run': {},
      'workspace focus': {},
      'tab focus': {},
    } })
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect((await fail(r.chats.openInTerminal(ID)))._tag).toBe('Conflict') // running
    await sleep(150) // fake pi arms its hold 60 ms after the prompt
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await until(() => r.pi.live(readdirFile(r)).status === 'idle')
    expect(await Effect.runPromise(r.chats.openInTerminal(ID))).toMatchObject({ workspaceId: 'w9', paneId: 'w9:p1' })
    const calls = r.hCalls()
    expect(calls).toContainEqual(['pane', 'run', 'w9:p1', `pi --session ${ID}`])
    expect(calls.find((c) => c[0] === 'tab')).toContain('--no-focus')
    expect(calls.slice(-2)).toEqual([['workspace', 'focus', 'w9'], ['tab', 'focus', 'w9:t1']])
    for (const c of calls) for (const f of ['--session', 'close', 'remove']) expect(c).not.toContain(f)
    await until(() => !r.pi.has(readdirFile(r))) // idle process was released first
  })

  it('pending placeholder: not added when handled; expires after 3 min without a file', async () => {
    const r = rig({ spyPi: (pi) => ({ ...pi, start: async (a: any) => ({ ...(await pi.start(a)), disposition: 'handled' }) }) as PiApi })
    const made0 = await Effect.runPromise(r.chats.create({ text: 'cmd' }))
    expect(made0).toEqual({ id: null, disposition: 'handled' })
    expect(await Effect.runPromise(r.chats.list())).toHaveLength(0)
    await r.close()
    const r2 = rig()
    const made = await Effect.runPromise(r2.chats.create({ text: 'hello' }))
    expect(await Effect.runPromise(r2.chats.list())).toHaveLength(1)
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 4 * 60_000)
    try { expect(await Effect.runPromise(r2.chats.list())).toHaveLength(0); expect((await fail(r2.chats.get(made.id)))._tag).toBe('NotFound') } finally { spy.mockRestore() }
    await r2.close()
  })

  it('track: no subscription left once the process is gone', async () => {
    let subs = 0
    const r = rig({ spyPi: (pi) => ({ ...pi, subscribe: (f: string, cb: any) => { subs++; const off = pi.subscribe(f, cb); return () => { subs--; off() } } }) as PiApi })
    const file = r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect(subs).toBe(1)
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await r.pi.release(file); await until(() => !r.pi.has(file))
    await until(() => subs === 0)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect(subs).toBe(1)
    await r.close()
  })
})

describe('Chats: models', () => {
  it('returns pi models and settings defaults', async () => {
    const r = rig()
    writeFileSync(join(r.dir, 'settings.json'), JSON.stringify({ defaultProvider: 'claude-code', defaultModel: 'claude-opus-5-5', defaultThinkingLevel: 'medium' }))
    const m = await Effect.runPromise(r.chats.models())
    expect(m.models.map((x) => x.modelId)).toEqual(['claude-haiku-4-5', 'claude-opus-5-5'])
    expect(m.defaults).toEqual({ provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'medium' })
  })
})

describe('Chats: stream', () => {
  const collect = (r: ReturnType<typeof rig>, since?: number) => {
    const frames: ChatUpdate[] = []
    const fiber = Effect.runFork(Effect.flatMap(r.chats.watch(ID, since), (s) => Stream.runForEach(s, (u) => Effect.sync(() => void frames.push(u)))))
    return { frames, stop: () => Effect.runPromise(Fiber.interrupt(fiber)) }
  }

  it('first frame, since catch-up, live tail, reset on shrink, owner/status in every frame', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const a = collect(r)
    await until(() => a.frames.length >= 1)
    expect(a.frames[0]).toMatchObject({ cursor: 2, owner: null, status: 'idle', queued: [] })
    expect(a.frames[0]!.messages.map((m) => m.seq)).toEqual([1, 2])

    appendFileSync(file, user('u2', 'a1', 'more'))
    await until(() => a.frames.some((f) => f.messages.some((m) => m.id === 'u2')))
    const live = a.frames.find((f) => f.messages.some((m) => m.id === 'u2'))!
    expect(live.messages.map((m) => m.id)).toEqual(['u2']); expect(live.cursor).toBe(3)

    const b = collect(r, 3) // reconnect with the cursor: only seq >= 3
    await until(() => b.frames.length >= 1)
    expect(b.frames[0]!.messages.map((m) => m.id)).toEqual(['u2']); expect(b.frames[0]!.reset).toBeUndefined()
    const c = collect(r, 99) // cursor beyond the file → reset
    await until(() => c.frames.length >= 1)
    expect(c.frames[0]).toMatchObject({ reset: true }); expect(c.frames[0]!.messages).toHaveLength(3)

    writeFileSync(file, header(ID, r.chatsCwd) + user('u1', null, 'hello')) // rewrite, shorter
    await until(() => a.frames.some((f) => f.reset))
    expect(a.frames.find((f) => f.reset)!.messages.map((m) => m.id)).toEqual(['u1'])
    await Promise.all([a.stop(), b.stop(), c.stop()])
  })

  it('follows pi live state, then terminal ownership flips the frame', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const a = collect(r)
    await until(() => a.frames.length >= 1)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    await until(() => a.frames.some((f) => f.owner === 'piano' && f.live.status === 'running'))
    expect(a.frames.at(-1)!.status).toBe('running')
    await Effect.runPromise(r.chats.send(ID, body('next')))
    await until(() => a.frames.some((f) => (f.queued ?? []).includes('next')))
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await r.pi.release(file); await until(() => !r.pi.has(file))
    await a.stop(); await r.close()
  })

  it('cleans up on disconnect, including an immediate one', async () => {
    let subs = 0
    const r = rig({ spyPi: (pi) => ({ ...pi, subscribe: (f: string, cb: any) => { subs++; const off = pi.subscribe(f, cb); return () => { subs--; off() } } }) as PiApi })
    r.chatFile(ID, BASIC)
    const a = collect(r); await a.stop() // interrupted before the first frame
    const b = collect(r); await until(() => b.frames.length >= 1); await b.stop()
    await sleep(100)
    expect(subs).toBe(0)
    const n = b.frames.length; await sleep(1200)
    expect(b.frames.length).toBe(n)
  })
})
