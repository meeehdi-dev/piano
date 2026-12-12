import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync, unlinkSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { LineSplitter, type RpcChild } from './rpc'

/** Client of pi-host/host.mjs: a detached process owning the pooled pi children, so a server reload doesn't EOF them. JSONL over a unix socket. */
export interface HostOptions {
  socket: string
  /** Socket for the script as it is now (a host started later runs the current script); defaults to `socket`. */
  socketFor?: () => string
  script: string
  piBin: string
  log: string
}
interface HostChildInfo {
  id: string
  pid: number
  meta?: { key?: string; cwd?: string } & Record<string, unknown>
  running?: boolean
  /** pid of the piano process attached to it (absent while unattached or from older hosts). */
  owner?: number
}
interface HostHello {
  proto: number
  version: string
  children: HostChildInfo[]
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** sha1 of the host script; a host reporting another version is stale. */
export const hostVersion = (script: string) => createHash('sha1').update(readFileSync(script)).digest('hex')

const isControl = (o: any) => !!o && (o.type === '__host' || (o.type === undefined && typeof o.op === 'string'))
const parse = (line: string) => {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

const connectSock = (path: string) =>
  new Promise<Socket>((resolve, reject) => {
    const s = connect(path)
    s.once('connect', () => {
      s.removeAllListeners('error')
      resolve(s)
    })
    s.once('error', reject)
  })

/** Sends the first control line and waits for the `expect` reply. Lines that follow it (replay) are kept in `early` / emitted as `line` once someone listens. */
const talk = async (path: string, first: Record<string, unknown>, expect: string, timeoutMs = 5000) => {
  const sock = await connectSock(path)
  const split = new LineSplitter()
  const em = new EventEmitter()
  const early: string[] = []
  let reply: any
  const result = new Promise<any>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('pi host did not answer')), timeoutMs)
    sock.on('error', (e) => {
      clearTimeout(t)
      reject(e)
    })
    sock.on('close', () => {
      clearTimeout(t)
      reject(new Error('pi host closed the connection'))
    })
    sock.on('data', (c: Buffer) => {
      for (const line of split.push(c)) {
        if (reply) {
          if (em.listenerCount('line')) em.emit('line', line)
          else early.push(line)
          continue
        }
        const o = parse(line)
        if (!isControl(o)) continue
        if (o.op === 'error') {
          clearTimeout(t)
          reject(new Error(String(o.message ?? 'pi host error')))
          return
        }
        if (o.op === expect) {
          clearTimeout(t)
          reply = o
          resolve(o)
        }
      }
    })
  })
  sock.write(`${JSON.stringify({ type: '__host', ...first })}\n`)
  try {
    await result
  } catch (e) {
    sock.destroy()
    throw e
  }
  return { sock, reply, em, early }
}

/** A hosted pi child as an RpcChild. Output is held until someone listens (replay arrives right after `attached`). */
export class HostChild extends EventEmitter {
  readonly stdout = this.stream('stdout')
  readonly stderr = this.stream('stderr')
  readonly stdin = Object.assign(new EventEmitter(), {
    write: (s: string) => this.sock.write(s),
    end: () => this.control({ op: 'close', termMs: this.termMs }),
  })
  private exited?: [number | null, NodeJS.Signals | null]
  private detached = false
  private held: Record<'stdout' | 'stderr', Buffer[]> = { stdout: [], stderr: [] }
  private listening = { stdout: false, stderr: false }

  constructor(
    private readonly sock: Socket,
    readonly id: string,
    readonly pid: number,
    private readonly termMs: number,
    em: EventEmitter,
    early: string[],
  ) {
    super()
    sock.on('error', () => {})
    const handle = (line: string) => {
      const o = parse(line)
      if (isControl(o)) {
        if (o.op === 'stderr') this.out('stderr', Buffer.from(String(o.text ?? '')))
        else if (o.op === 'exit') this.finish(o.code ?? null, o.signal ?? null)
        return
      }
      this.out('stdout', Buffer.from(`${line}\n`))
    }
    em.on('line', handle)
    for (const l of early) handle(l)
    sock.on('close', () => {
      if (this.detached || this.exited) return
      this.out('stderr', Buffer.from('pi host exited'))
      this.finish(null, null)
    })
  }

  private stream(name: 'stdout' | 'stderr') {
    const e = new EventEmitter()
    const on = e.on.bind(e)
    return Object.assign(e, {
      on: (ev: string, f: (...a: any[]) => void) => {
        on(ev, f)
        if (ev === 'data' && !this.listening[name]) {
          this.listening[name] = true
          const h = this.held[name]
          this.held[name] = []
          // async: the consumer (RpcClient) registers its own listeners right after attaching
          queueMicrotask(() => {
            for (const b of h) e.emit('data', b)
          })
        }
        return e
      },
    })
  }
  private out(name: 'stdout' | 'stderr', b: Buffer) {
    if (this.listening[name]) this[name].emit('data', b)
    else this.held[name].push(b)
  }
  private finish(code: number | null, signal: NodeJS.Signals | null) {
    if (this.exited) return
    this.exited = [code, signal]
    this.emit('close', code, signal)
    this.sock.end()
  }
  private control(o: Record<string, unknown>) {
    if (!this.sock.destroyed) this.sock.write(`${JSON.stringify({ type: '__host', ...o })}\n`)
    return true
  }

  override once(ev: string | symbol, f: (...a: any[]) => void): this {
    if (ev === 'close' && this.exited) {
      const e = this.exited
      queueMicrotask(() => f(...e))
    } else super.once(ev, f)
    return this
  }
  kill(signal: NodeJS.Signals = 'SIGTERM') {
    return this.control({ op: 'kill', signal })
  }
  /** Drop the connection silently; the child keeps running in the host and no exit is reported. */
  detach() {
    this.detached = true
    this.sock.destroy()
  }
  /** Updates the host's meta for this child. */
  meta(meta: Record<string, unknown>) {
    this.control({ op: 'meta', meta })
  }
}

export interface HostClient {
  hello(): Promise<HostHello>
  /** The host exits once it has no children. */
  retire(): Promise<void>
  spawn(
    a: { args: string[]; cwd: string; env: NodeJS.ProcessEnv; meta?: Record<string, unknown> },
    termMs?: number,
  ): Promise<HostChild & RpcChild>
  attach(id: string, termMs?: number): Promise<HostChild & RpcChild>
}

/** A client for the host on `socket`; connects per call and never starts a host. */
export const hostClient = (socket: string): HostClient => ({
  async hello() {
    const { sock, reply } = await talk(socket, { op: 'hello', proto: 1 }, 'hello')
    sock.destroy()
    return { proto: reply.proto, version: reply.version, children: reply.children ?? [] }
  },
  async retire() {
    const { sock } = await talk(socket, { op: 'hello', proto: 1 }, 'hello')
    await new Promise<void>((r) => sock.write(`${JSON.stringify({ type: '__host', op: 'retire' })}\n`, () => r()))
    sock.destroy()
  },
  async spawn(a, termMs = 5000) {
    const { sock, reply, em, early } = await talk(socket, { op: 'spawn', ...a, owner: process.pid }, 'spawned')
    return new HostChild(sock, reply.id, reply.pid, termMs, em, early) as HostChild & RpcChild
  },
  async attach(id, termMs = 5000) {
    const { sock, reply, em, early } = await talk(socket, { op: 'attach', id, owner: process.pid }, 'attached')
    return new HostChild(sock, reply.id ?? id, reply.pid, termMs, em, early) as HostChild & RpcChild
  },
})

/** Connects to the host, starting it (detached) when nobody listens; throws if it doesn't come up in ~2 s. */
export const ensureHost = async (o: HostOptions): Promise<HostClient> => {
  const probe = async () => {
    ;(await connectSock(o.socket)).destroy()
  }
  try {
    await probe()
  } catch (e: any) {
    if (e?.code !== 'ECONNREFUSED' && e?.code !== 'ENOENT') throw e
    if (e.code === 'ECONNREFUSED') {
      try {
        unlinkSync(o.socket)
      } catch {
        /* already gone */
      }
    }
    const child = spawn(process.execPath, [o.script, '--socket', o.socket, '--pi-bin', o.piBin, '--log', o.log], {
      detached: true,
      stdio: 'ignore',
    })
    child.on('error', () => {})
    child.unref()
    const t = Date.now()
    for (;;) {
      await sleep(50)
      try {
        await probe()
        break
      } catch (err: any) {
        if (Date.now() - t > 2000) throw new Error(`pi host did not start: ${err?.message ?? err}`, { cause: err })
      }
    }
  }
  return hostClient(o.socket)
}
