import { Context, Effect, Layer, Redacted, Schema } from 'effect'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AppConfig } from './Config'

export const LOGIN_TIMEOUT_MS = 10 * 60 * 1000
export const FINISH_TIMEOUT_MS = 60 * 1000

export class ClaudeLoginError extends Schema.TaggedError<ClaudeLoginError>()('ClaudeLoginError', {
  reason: Schema.Literals(['busy', 'no_pending', 'unsupported', 'spawn_failed', 'timeout', 'code_rejected', 'no_plan', 'exited']),
  message: Schema.String,
}) {}

/** Plain, secret-free messages per reason (S5 shows `message`). */
export const LOGIN_MESSAGES = {
  busy: 'A sign-in is already in progress. Cancel it or wait for it to time out',
  no_pending: 'No sign-in in progress. Start again',
  unsupported: 'Connecting from the app is not supported on this server. Paste a token instead',
  spawn_failed: 'Could not start Claude Code on the server',
  timeout: 'The sign-in timed out. Start again',
  code_rejected: 'That code was not accepted. It may be incomplete, expired or already used. Start again',
  no_plan: 'This Claude account needs a Pro or Max plan',
  exited: 'Claude Code stopped before finishing. Start again',
} as const

const err = (reason: keyof typeof LOGIN_MESSAGES) => new ClaudeLoginError({ reason, message: LOGIN_MESSAGES[reason] })

// OSC (incl. OSC-8 hyperlinks), CSI, charset/misc escapes, other control chars.
const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<=>]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[78=>]|[\x00-\x08\x0b-\x1f]/g
const GAP = /\x1b\[\d*G/g // Ink positions words with cursor moves instead of spaces

export const stripAnsi = (s: string) => s.replace(ANSI, (m) => (m === '\r' || m === '\n' ? m : ''))

/** First claude.ai authorize URL: from the OSC-8 payload if present, else from stripped text. */
export const parseUrl = (raw: string): string | undefined => {
  const osc = /\x1b\]8;[^;\x07\x1b]*;(https:\/\/claude\.ai\/oauth\/authorize\?[^\x07\x1b\s]+)/.exec(raw)
  if (osc) return osc[1]
  return /https:\/\/claude\.ai\/oauth\/authorize\?[^\s]+/.exec(stripAnsi(raw))?.[0]
}

/** `sk-ant-oat01-…`, joining lines a narrow terminal wrapped mid-token. */
export const parseToken = (raw: string): string | undefined => {
  const lines = stripAnsi(raw).split(/\r?\n|\r/)
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i]!.indexOf('sk-ant-oat01-')
    if (at < 0) continue
    let tok = lines[i]!.slice(at).trim().split(/\s/)[0]!
    // Only a line that fills the width can continue; join following pure-token lines.
    let j = i + 1
    for (; j < lines.length && /^[A-Za-z0-9_-]+$/.test(lines[j]!.trim()); j++) tok += lines[j]!.trim()
    // Still streaming: the line after the token has not arrived yet.
    if (j >= lines.length) return undefined
    const m = /^sk-ant-oat01-[A-Za-z0-9_-]{20,}/.exec(tok)
    if (m) return m[0]
  }
  return undefined
}

export type LoginFailure = 'code_rejected' | 'no_plan'
export const parseFailure = (raw: string): LoginFailure | undefined => {
  const text = stripAnsi(raw.replace(GAP, ' ')).replace(/\s+/g, ' ')
  if (/wasn'?t accepted|OAuth error/i.test(text)) return 'code_rejected'
  if (/Pro or Max|requires? a (Pro|Max)|subscription (is )?required/i.test(text.replace(/Claude subscription required\./i, ''))) return 'no_plan'
  return undefined
}

/** `code#state` as shown by the callback page. */
export const validCode = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,512}#[A-Za-z0-9_-]{1,512}$/.test(s.trim())

const LOGIN_ENV_KEYS = ['PATH', 'HOME', 'LANG', 'LC_ALL'] as const

/** Allowlist: the child must never see BETTER_AUTH_SECRET, CREDENTIALS_KEY, SETUP_TOKEN or any API key. */
export const loginEnv = (base: Record<string, string | undefined>, configDir: string): Record<string, string> => {
  const env: Record<string, string> = {}
  for (const k of LOGIN_ENV_KEYS) if (base[k] !== undefined) env[k] = base[k]!
  return { ...env, TERM: base.TERM ?? 'xterm-256color', CLAUDE_CONFIG_DIR: configDir, COLUMNS: '500', LINES: '50', DISABLE_AUTOUPDATER: '1' }
}

export type SpawnFn = (cmd: string, args: ReadonlyArray<string>, opts: { env: Record<string, string>; detached: boolean; stdio: ['pipe', 'pipe', 'pipe'] }) => ChildProcess

export interface ClaudeLoginShape {
  /** Spawns `claude setup-token` under a pty and resolves with the authorize URL. */
  readonly start: () => Effect.Effect<{ url: string }, ClaudeLoginError>
  /** Feeds the pasted `code#state`; resolves with the token. Ends the login either way. */
  readonly finish: (code: string) => Effect.Effect<Redacted.Redacted<string>, ClaudeLoginError>
  readonly cancel: () => Effect.Effect<void>
}

export interface ClaudeLoginOptions {
  readonly spawn?: SpawnFn
  readonly platform?: NodeJS.Platform
  readonly timeoutMs?: number
  readonly finishTimeoutMs?: number
  /** Pause between the pasted code and Enter. */
  readonly submitDelayMs?: number
  readonly env?: Record<string, string | undefined>
}

interface Pending {
  readonly child: ChildProcess
  readonly dir: string
  out: string
  exited: boolean
  readonly timer: NodeJS.Timeout
  timedOut: boolean
  /** Called on every output chunk / exit. */
  waiter?: () => void
}

export class ClaudeLogin extends Context.Service<ClaudeLogin, ClaudeLoginShape>()('piano/services/ClaudeLogin') {
  static readonly make = (options: ClaudeLoginOptions = {}) =>
    Layer.effect(
      ClaudeLogin,
      Effect.gen(function*() {
        const { dataDir } = yield* AppConfig
        const platform = options.platform ?? process.platform
        const doSpawn: SpawnFn = options.spawn ?? ((c, a, o) => spawn(c, [...a], o))
        const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS
        const finishTimeoutMs = options.finishTimeoutMs ?? FINISH_TIMEOUT_MS
        const submitDelayMs = options.submitDelayMs ?? 300
        const baseEnv = options.env ?? process.env
        let pending: Pending | undefined

        const kill = (p: Pending) => {
          clearTimeout(p.timer)
          if (!p.exited) {
            try {
              if (p.child.pid) process.kill(-p.child.pid, 'SIGKILL') // whole group: script + claude
              else p.child.kill('SIGKILL')
            } catch { try { p.child.kill('SIGKILL') } catch { /* gone */ } }
          }
          p.waiter?.()
        }
        const teardown = async (p: Pending) => {
          if (pending === p) pending = undefined
          kill(p)
          await rm(p.dir, { recursive: true, force: true })
        }

        /** Resolves with the first non-undefined `check(output)`, or an error on exit/timeout. */
        const waitFor = <A>(p: Pending, check: (out: string) => A | undefined, onExit: LoginFailure | 'exited', limitMs?: number): Promise<A> =>
          new Promise((resolve, reject) => {
            const poll = () => {
              const hit = check(p.out)
              if (hit !== undefined) return done(() => resolve(hit))
              const failure = parseFailure(p.out)
              if (failure) return done(() => reject(err(failure)))
              if (p.timedOut) return done(() => reject(err('timeout')))
              if (p.exited || pending !== p) return done(() => reject(err(onExit)))
            }
            const limit = limitMs === undefined ? undefined : setTimeout(() => { p.timedOut = true; poll() }, limitMs)
            const done = (f: () => void) => { clearTimeout(limit); p.waiter = undefined; f() }
            p.waiter = poll
            poll()
          })

        const start: ClaudeLoginShape['start'] = () =>
          Effect.gen(function*() {
            if (pending) return yield* err('busy')
            if (platform !== 'linux') return yield* err('unsupported')
            const tmp = join(dataDir, 'tmp')
            mkdirSync(tmp, { recursive: true, mode: 0o700 })
            const dir = mkdtempSync(join(tmp, 'claude-login-'))
            const env = loginEnv(baseEnv, dir)
            const args = ['-qfc', 'claude setup-token', '/dev/null']
            let child: ChildProcess
            try {
              child = doSpawn('script', args, { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
            } catch {
              yield* Effect.promise(() => rm(dir, { recursive: true, force: true }))
              return yield* err('spawn_failed')
            }
            const p: Pending = {
              child, dir, out: '', exited: false, timedOut: false,
              timer: setTimeout(() => { p.timedOut = true; void teardown(p) }, timeoutMs),
            }
            p.timer.unref?.()
            pending = p
            const onData = (b: Buffer | string) => { p.out = (p.out + b.toString()).slice(-200_000); p.waiter?.() }
            child.stdout?.on('data', onData)
            child.stderr?.on('data', onData)
            child.stdin?.on('error', () => {})
            child.on('error', () => { p.exited = true; p.waiter?.() })
            child.on('exit', () => { p.exited = true; p.waiter?.() })
            const url = yield* Effect.tryPromise({
              try: () => waitFor(p, parseUrl, 'exited'),
              catch: (e) => (e instanceof ClaudeLoginError ? e : err('exited')),
            }).pipe(Effect.tapError(() => Effect.promise(() => teardown(p))))
            p.out = '' // keep the URL out of the token search
            return { url }
          })

        const finish: ClaudeLoginShape['finish'] = (code) =>
          Effect.gen(function*() {
            const p = pending
            if (!p) return yield* err('no_pending')
            if (!validCode(code)) {
              yield* Effect.promise(() => teardown(p))
              return yield* err('code_rejected')
            }
            p.out = ''
            p.child.stdin?.write(code.trim())
            // shortcut: fixed delay; Ink treats one big chunk as a paste and swallows the trailing CR, so Enter goes separately. Upgrade if the CLI changes.
            yield* Effect.promise(() => new Promise<void>((r) => setTimeout(r, submitDelayMs)))
            p.child.stdin?.write('\r')
            const token = yield* Effect.tryPromise({
              try: () => waitFor(p, parseToken, 'exited', finishTimeoutMs),
              catch: (e) => (e instanceof ClaudeLoginError ? e : err('exited')),
            }).pipe(Effect.ensuring(Effect.promise(() => teardown(p))))
            return Redacted.make(token)
          })

        yield* Effect.addFinalizer(() => (pending ? Effect.promise(() => teardown(pending!)) : Effect.void))

        return ClaudeLogin.of({
          start,
          finish,
          cancel: () => (pending ? Effect.promise(() => teardown(pending!)) : Effect.void),
        })
      }),
    )

  static readonly layer = ClaudeLogin.make()
}
