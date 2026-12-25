import { Context, Layer } from 'effect'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { childEnv } from './Pi'
import { LineSplitter } from '../utils/rpc'
import type { ClaudeLimits, LimitWindow } from '../../shared/types/usage'

const MIN = 60_000

const ARGS = [
  ...['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
  ...['--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands'],
  ...['--no-session-persistence', '--mcp-config', '{"mcpServers":{}}'],
]
// `get_usage` is undocumented (verified with claude 2.1.358).
const REQUESTS = [
  { type: 'control_request', request_id: 'i', request: { subtype: 'initialize' } },
  { type: 'control_request', request_id: 'u', request: { subtype: 'get_usage', skip_behaviors: true } },
]

export interface UsageDeps {
  /** Base env, read for each request (default process.env). */
  env?: NodeJS.ProcessEnv
  now?: () => number
  timeoutMs?: number
}

/** Same env rules as pi-claude-code, so piano sees the same Claude login as pi. */
const claudeEnv = (base?: NodeJS.ProcessEnv) => {
  const env = childEnv(base)
  delete env.ANTHROPIC_API_KEY
  if (env.PI_CLAUDE_CODE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = env.PI_CLAUDE_CODE_CONFIG_DIR
  return env
}

/** One `get_usage` answer from a short-lived `claude` process. */
const askClaude = (env: NodeJS.ProcessEnv, timeoutMs: number) =>
  new Promise<unknown>((resolve, reject) => {
    const child = spawn(env.PI_CLAUDE_CODE_COMMAND || 'claude', ARGS, { cwd: tmpdir(), env })
    let stderr = ''
    const fail = (why: string) => reject(new Error(stderr.trim() ? `${why}: ${stderr.trim()}` : why))
    // Runs until the process closes, not until the answer: a process that does not exit is killed too.
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(`no answer in ${timeoutMs} ms`)
    }, timeoutMs)
    child.once('error', (e) => {
      clearTimeout(timer)
      fail(e.message)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      fail(`claude exited (${signal ?? code}) without an answer`)
    })
    child.stderr.on('data', (c: Buffer) => {
      stderr = (stderr + c.toString('utf8')).slice(-300)
    })
    const split = new LineSplitter()
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of split.push(chunk)) {
        let rec: any
        try {
          rec = JSON.parse(line)
        } catch {
          continue // not protocol data
        }
        if (rec?.type !== 'control_response' || rec.response?.request_id !== 'u') continue
        if (rec.response.subtype === 'success') resolve(rec.response.response)
        else fail(`get_usage failed: ${String(rec.response.error ?? rec.response.subtype)}`)
        child.stdin.end() // only now: an earlier EOF ends the process before it answers
      }
    })
    child.stdin.on('error', () => {}) // EPIPE after exit is reported via `close`
    child.stdin.write(REQUESTS.map((r) => `${JSON.stringify(r)}\n`).join(''))
  })

const toWindow = (w: any): LimitWindow | null => {
  if (!Number.isFinite(w?.utilization)) return null
  const resetsAt = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN
  return { pct: Math.min(100, Math.max(0, w.utilization)), resetsAt: Number.isNaN(resetsAt) ? null : resetsAt }
}

/** One cache for all tabs. No timer: a `get` refreshes only when the cache is too old. */
export const makeUsage = (d: UsageDeps = {}) => {
  const now = d.now ?? Date.now
  let last: ClaudeLimits = { state: 'error', fiveHour: null, sevenDay: null }
  let failures = 0
  let nextAt = -Infinity
  let running: Promise<ClaudeLimits> | undefined

  const refresh = async (): Promise<ClaudeLimits> => {
    try {
      const a: any = await askClaude(claudeEnv(d.env), d.timeoutMs ?? 15_000)
      if (a?.rate_limits_available === false) {
        last = { state: 'none', fiveHour: null, sevenDay: null }
      } else {
        const limits = a?.rate_limits
        // Assumed to be the answer when the Claude API refuses the request (429).
        if (!limits || typeof limits !== 'object') throw new Error('get_usage answered without rate_limits')
        last = { state: 'ok', fiveHour: toWindow(limits.five_hour), sevenDay: toWindow(limits.seven_day) }
      }
      failures = 0
      nextAt = now() + 5 * MIN
    } catch (e) {
      console.error('[piano] claude usage failed:', e instanceof Error ? e.message : e)
      last =
        last.state === 'ok' || last.state === 'stale'
          ? { ...last, state: 'stale' }
          : { state: 'error', fiveHour: null, sevenDay: null }
      nextAt = now() + Math.min(60, 5 * 2 ** failures++) * MIN
    }
    return last
  }

  const get = async (): Promise<ClaudeLimits> => {
    if (running) return running
    if (now() < nextAt) return last
    running = refresh().finally(() => {
      running = undefined
    })
    return running
  }
  return { get }
}

export class Usage extends Context.Service<Usage, ReturnType<typeof makeUsage>>()('piano/services/Usage') {
  static readonly layer = Layer.sync(Usage, () => Usage.of(makeUsage()))
}
