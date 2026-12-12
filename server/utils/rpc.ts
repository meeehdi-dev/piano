import { randomBytes } from 'node:crypto'

/** One decoded stdout record (response or event). */
export type RpcRecord = { type: string } & Record<string, any>

/** Splits a byte stream on LF only (never readline: U+2028/2029 are valid inside JSON strings). A trailing CR is stripped. */
export class LineSplitter {
  private buf: Buffer = Buffer.alloc(0)
  push(chunk: Buffer): string[] {
    const lines: string[] = []
    let b = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    for (let i = b.indexOf(0x0a); i !== -1; i = b.indexOf(0x0a)) {
      let line = b.subarray(0, i)
      if (line[line.length - 1] === 0x0d) line = line.subarray(0, -1)
      lines.push(line.toString('utf8'))
      b = b.subarray(i + 1)
    }
    this.buf = Buffer.from(b)
    return lines
  }
}

/** What RpcClient needs from a child: a ChildProcess satisfies it, so does the pi-host socket adapter. */
export interface RpcChild {
  readonly pid?: number
  stdin: {
    write(s: string): boolean
    end(): unknown
    on(e: 'error', f: (err: Error) => void): unknown
    once(e: 'drain', f: () => void): unknown
  }
  stdout: { on(e: 'data', f: (c: Buffer) => void): unknown }
  stderr: { on(e: 'data', f: (c: Buffer) => void): unknown }
  kill(signal?: NodeJS.Signals): unknown
  once(e: 'error', f: (err: Error) => void): unknown
  once(e: 'close', f: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
}

export interface RpcExit {
  code: number | null
  signal: NodeJS.Signals | null
}

/** Minimal JSONL client over a pi `--mode rpc` child: id correlation, event fan-out, exit handling. */
export class RpcClient {
  /** Resolves once, when the child is gone (also on spawn failure). */
  readonly exited: Promise<RpcExit>
  stderrTail = ''
  private seq = 0
  /** Random per client: a late response of an old client must not resolve a new client's request. */
  private readonly prefix = `${randomBytes(4).toString('hex')}-`
  private done = false
  private readonly pending = new Map<
    string,
    { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >()
  private readonly listeners = new Set<(r: RpcRecord) => void>()

  constructor(private readonly child: RpcChild) {
    const split = new LineSplitter()
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of split.push(chunk)) this.onLine(line)
    })
    child.stderr.on('data', (c: Buffer) => {
      this.stderrTail = (this.stderrTail + c.toString('utf8')).slice(-2000)
    })
    child.stdin.on('error', () => {}) // EPIPE after exit is reported via `exited`
    this.exited = new Promise((resolve) => {
      let settled = false
      const finish = (e: RpcExit, err?: Error) => {
        if (settled) return
        settled = true
        this.done = true
        const why =
          err?.message ?? `pi exited${e.code != null ? ` (code ${e.code})` : e.signal ? ` (${e.signal})` : ''}`
        const msg = this.stderrTail.trim() ? `${why}: ${this.stderrTail.trim().slice(-300)}` : why
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer)
          this.pending.delete(id)
          p.reject(new Error(msg))
        }
        resolve(e)
      }
      child.once('error', (err) => finish({ code: null, signal: null }, err))
      child.once('close', (code, signal) => finish({ code, signal }))
    })
  }

  get alive() {
    return !this.done
  }
  get pid() {
    return this.child.pid
  }

  /** Subscribe to events (everything that is not a correlated response). Returns unsubscribe. */
  on(listener: (r: RpcRecord) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private onLine(line: string) {
    if (!line.trim()) return
    let rec: RpcRecord
    try {
      rec = JSON.parse(line)
    } catch {
      return
    } // not protocol data
    if (rec.type === 'response' && typeof rec.id === 'string') {
      const p = this.pending.get(rec.id)
      if (!p) return
      clearTimeout(p.timer)
      this.pending.delete(rec.id)
      if (rec.success === false) p.reject(new Error(String(rec.error ?? `${rec.command} failed`)))
      else p.resolve(rec.data)
      return
    }
    for (const l of this.listeners) l(rec)
  }

  /** Honors stdin backpressure. */
  async send(record: Record<string, unknown>): Promise<void> {
    if (this.done) throw new Error('pi is not running')
    if (!this.child.stdin.write(`${JSON.stringify(record)}\n`)) {
      await new Promise<void>((r) => {
        this.child.stdin.once('drain', () => r())
        void this.exited.then(() => r())
      })
    }
  }

  /** Sends a command and resolves with the response `data`; rejects on `success:false`, timeout or exit. */
  request<T = any>(command: { type: string } & Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    if (this.done) return Promise.reject(new Error('pi is not running'))
    const id = `${this.prefix}${++this.seq}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`pi did not answer ${command.type} in ${timeoutMs} ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.send({ ...command, id }).catch((e) => {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e instanceof Error ? e : new Error(String(e)))
      })
    })
  }

  /** Orderly shutdown (stdin EOF, rpc.md). SIGTERM after `termMs`, SIGKILL after another `termMs`. */
  async close(termMs = 5000): Promise<RpcExit> {
    if (!this.done) {
      this.child.stdin.end()
      const t1 = setTimeout(() => this.child.kill('SIGTERM'), termMs)
      const t2 = setTimeout(() => this.child.kill('SIGKILL'), termMs * 2)
      void this.exited.then(() => {
        clearTimeout(t1)
        clearTimeout(t2)
      })
    }
    return this.exited
  }
}
