import { Effect, Layer, ManagedRuntime, Redacted } from 'effect'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeLogin, LOGIN_ARGS, parseFailure, parseUrl, swapDir, validCode, type SpawnFn, type StatusFn } from '../server/services/ClaudeLogin'
import { loginHttpError } from '../server/utils/claude'
import { claudeEnv, wrapClaudeProvider } from '../server/services/ClaudeProvider'
import { AppConfig, loadConfigFrom } from '../server/services/Config'
import { createClaudeCodeProvider } from '@piano/pi-claude-code'

const URL_ = 'https://claude.ai/oauth/authorize?abcDEF123_-abcDEF123_-abcDEF123_-abcDEF123_-xyz'
const banner = `\x1b7\x1b[r\x1b[?25hWelcome\x1b[9Gto\x1b[12GClaude\r\r\n\x1b]11;?\x07\x1b[c\x1b[2GBrowser\x1b[10Gdidn't\x1b[17Gopen?\r\r\n`
const withUrl = `${banner}\x1b]8;id=1kkdg1q;${URL_}\x07${URL_}\x1b]8;;\x07\r\r\n\x1b[2GPaste\x1b[8Gcode\r\r\n`
const authLogin = `Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\n${URL_}\r\nPaste code here if prompted > `
const rejected = `Paste code here if prompted > abc#def\r\r\nSigning in…\r\nCouldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt.\r\n`

describe('parsers', () => {
  it('extracts the URL from OSC-8 and from plain ANSI text', () => {
    expect(parseUrl(withUrl)).toBe(URL_)
    expect(parseUrl(`x\x1b[1m${URL_}\x1b[0m\r\n`)).toBe(URL_)
    expect(parseUrl(authLogin)).toBe(URL_)
    expect(parseUrl(banner)).toBeUndefined()
  })
  it('detects a rejected code but not the banner', () => {
    expect(parseFailure(rejected)).toBe('code_rejected')
    expect(parseFailure(withUrl)).toBeUndefined()
    expect(parseFailure(authLogin)).toBeUndefined()
    expect(parseFailure('Claude subscription required.\r\n')).toBeUndefined()
  })
  it('validates code format', () => {
    expect(validCode('abc_-1#def_-2')).toBe(true)
    expect(validCode('nohash')).toBe(false)
    expect(validCode('a#b c')).toBe(false)
  })
})

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'piano-cl-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

class FakeChild extends EventEmitter {
  stdout = new PassThrough(); stderr = new PassThrough(); stdin = new PassThrough(); pid = undefined
  written = ''
  writes: string[] = []
  killed = false
  constructor() { super(); this.stdin.on('data', (b) => { this.written += b.toString(); this.writes.push(b.toString()) }) }
  kill() { this.killed = true; this.emit('exit', null) }
  exitWith(code: number) { this.emit('exit', code) }
}

const setup = (opts: { timeoutMs?: number; finishTimeoutMs?: number; platform?: NodeJS.Platform; env?: Record<string, string>; status?: StatusFn } = {}) => {
  const child = new FakeChild()
  const calls: Array<{ cmd: string; args: ReadonlyArray<string>; env: Record<string, string> }> = []
  const spawn: SpawnFn = (cmd, args, o) => { calls.push({ cmd, args, env: o.env }); return child as never }
  const cfg = Layer.effect(AppConfig, loadConfigFrom({ DATA_DIR: dir, BETTER_AUTH_SECRET: 'a'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000', CREDENTIALS_KEY: Buffer.alloc(32).toString('base64') }))
  const rt = ManagedRuntime.make(ClaudeLogin.make({ spawn, platform: opts.platform ?? 'linux', timeoutMs: opts.timeoutMs, finishTimeoutMs: opts.finishTimeoutMs, submitDelayMs: 20, status: opts.status ?? (async () => ({ loggedIn: true, plan: 'max' })), env: { PATH: '/bin', ANTHROPIC_API_KEY: 'sk-x', ...opts.env } }).pipe(Layer.provideMerge(cfg)))
  const login = <A, E>(f: (l: typeof ClaudeLogin.Service) => Effect.Effect<A, E>) => rt.runPromise(ClaudeLogin.use(f))
  const flip = <A, E>(f: (l: typeof ClaudeLogin.Service) => Effect.Effect<A, E>) => rt.runPromise(ClaudeLogin.use((l) => Effect.flip(f(l))))
  return { child, calls, rt, login, flip }
}
const tmpEntries = () => (existsSync(join(dir, 'tmp')) ? readdirSync(join(dir, 'tmp')) : [])

describe('ClaudeLogin', () => {
  it('start → url, finish feeds code, exit 0 + status → plan and the staging dir replaces DATA_DIR/claude', async () => {
    const t = setup()
    mkdirSync(join(dir, 'claude'))
    writeFileSync(join(dir, 'claude', 'old'), 'old')
    const p = t.login((l) => l.start())
    t.child.stdout.write(authLogin)
    expect(await p).toEqual({ url: URL_ })
    expect(t.calls[0]).toMatchObject({ cmd: 'script', args: [...LOGIN_ARGS] })
    expect(LOGIN_ARGS[1]).toContain('stty cols 500')
    expect(t.calls[0]!.env.ANTHROPIC_API_KEY).toBeUndefined()
    const staging = t.calls[0]!.env.CLAUDE_CONFIG_DIR!
    expect(staging.startsWith(join(dir, 'tmp', 'claude-login-'))).toBe(true)
    writeFileSync(join(staging, 'creds'), 'new')
    const f = t.login((l) => l.finish('abc#def'))
    await new Promise((r) => setTimeout(r, 5))
    expect(t.child.writes).toEqual(['abc#def'])
    await new Promise((r) => setTimeout(r, 40))
    expect(t.child.writes).toEqual(['abc#def', '\r'])
    t.child.exitWith(0)
    expect(await f).toEqual({ plan: 'max' })
    expect(readFileSync(join(dir, 'claude', 'creds'), 'utf8')).toBe('new')
    expect(existsSync(join(dir, 'claude', 'old'))).toBe(false)
    expect(readdirSync(dir).filter((n) => n.startsWith('claude.bak'))).toEqual([])
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
  })

  it('logged in without a subscription → no_plan, existing login untouched', async () => {
    const t = setup({ status: async () => ({ loggedIn: true }) })
    mkdirSync(join(dir, 'claude'))
    writeFileSync(join(dir, 'claude', 'old'), 'old')
    const p = t.login((l) => l.start())
    t.child.stdout.write(authLogin)
    await p
    const f = t.flip((l) => l.finish('abc#def'))
    await new Promise((r) => setTimeout(r, 40))
    t.child.exitWith(0)
    expect((await f).reason).toBe('no_plan')
    expect(readFileSync(join(dir, 'claude', 'old'), 'utf8')).toBe('old')
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
  })

  it('exit 0 but not logged in, or a non-zero exit → exited', async () => {
    for (const [code, status] of [[0, async () => ({ loggedIn: false })], [1, async () => ({ loggedIn: true, plan: 'max' })]] as const) {
      const t = setup({ status })
      const p = t.login((l) => l.start())
      t.child.stdout.write(authLogin)
      await p
      const f = t.flip((l) => l.finish('abc#def'))
      await new Promise((r) => setTimeout(r, 40))
      t.child.exitWith(code)
      expect((await f).reason).toBe('exited')
      await t.rt.dispose()
    }
  })

  it('one pending login at a time; cancel frees the slot', async () => {
    const t = setup()
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    expect((await t.flip((l) => l.start())).reason).toBe('busy')
    await t.login((l) => l.cancel())
    expect(t.child.killed).toBe(true)
    expect(tmpEntries()).toHaveLength(0)
    expect((await t.flip((l) => l.finish('a#b'))).reason).toBe('no_pending')
    await t.rt.dispose()
  })

  it('rejected code → code_rejected and kills the process', async () => {
    const t = setup()
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    const f = t.flip((l) => l.finish('a#b'))
    await new Promise((r) => setTimeout(r, 10))
    t.child.stdout.write(rejected)
    expect((await f).reason).toBe('code_rejected')
    expect(t.child.killed).toBe(true)
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
  })

  it('a stuck submit times out quickly with a typed error and tears down', async () => {
    const t = setup({ finishTimeoutMs: 60 })
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    expect((await t.flip((l) => l.finish('a#b'))).reason).toBe('timeout')
    expect(t.child.killed).toBe(true)
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
  })

  it('malformed code is refused without writing to the process', async () => {
    const t = setup()
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    expect((await t.flip((l) => l.finish('nohash'))).reason).toBe('code_rejected')
    expect(t.child.written).toBe('')
    await t.rt.dispose()
  })

  it('times out waiting for the URL and cleans up', async () => {
    const t = setup({ timeoutMs: 30 })
    expect((await t.flip((l) => l.start())).reason).toBe('timeout')
    expect(t.child.killed).toBe(true)
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
  })

  it('times out while awaiting the code; finish then reports no_pending', async () => {
    const t = setup({ timeoutMs: 80 })
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    await new Promise((r) => setTimeout(r, 150))
    expect(t.child.killed).toBe(true)
    expect((await t.flip((l) => l.finish('a#b'))).reason).toBe('no_pending')
    await t.rt.dispose()
  })

  it('is unsupported off linux', async () => {
    const a = setup({ platform: 'darwin' })
    expect((await a.flip((l) => l.start())).reason).toBe('unsupported')
    expect(a.calls).toHaveLength(0)
    await a.rt.dispose()
  })

  it('spawns with an env allowlist: no app secrets', async () => {
    const t = setup({ env: { BETTER_AUTH_SECRET: 's', CREDENTIALS_KEY: 'k', SETUP_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'o', HOME: '/h', LANG: 'C' } })
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    await p
    expect(Object.keys(t.calls[0]!.env).sort()).toEqual(['CLAUDE_CONFIG_DIR', 'DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'PATH', 'TERM'])
    await t.rt.dispose()
    expect(t.child.killed).toBe(true) // dispose kills the pending process
  })
})

describe('swapDir', () => {
  it('replaces the target; keeps the old dir when the swap fails', () => {
    const target = join(dir, 'claude'), staging = join(dir, 's')
    mkdirSync(target); writeFileSync(join(target, 'old'), 'old')
    mkdirSync(staging); writeFileSync(join(staging, 'new'), 'new')
    swapDir(staging, target)
    expect(readdirSync(target)).toEqual(['new'])
    expect(() => swapDir(join(dir, 'missing'), target)).toThrow()
    expect(readdirSync(target)).toEqual(['new'])
    expect(readdirSync(dir).filter((n) => n.includes('.bak'))).toEqual([])
  })
})

describe('validation messages', () => {
  it('unauthorized does not blame the plan; no_plan does', () => {
    ;(globalThis as any).createError = (o: object) => o // Nitro auto-import
    expect(loginHttpError('unauthorized').message).toBe('Claude rejected the sign-in. Try connecting again')
    expect(loginHttpError('unauthorized').message).not.toMatch(/Pro|Max/)
    expect(loginHttpError('no_plan').message).toMatch(/Pro or Max/)
  })
})

describe('ClaudeProvider env', () => {
  it('claudeEnv never contains ANTHROPIC_API_KEY and carries the token', () => {
    const env = claudeEnv('sk-ant-oat01-x', { ANTHROPIC_API_KEY: 'sk-bad', PATH: '/bin' }, '/d/claude')
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-x', DISABLE_AUTOUPDATER: '1', CLAUDE_CONFIG_DIR: '/d/claude', PATH: '/bin' })
  })
  it('the wrapped provider resolves the token per request as provider env, without an API key', async () => {
    let tok: string | undefined = 'sk-ant-oat01-one'
    const p = wrapClaudeProvider(createClaudeCodeProvider(), async () => tok, '/d/claude')
    const ctx = { env: async () => undefined, fileExists: async () => false }
    const r1 = await p.auth.apiKey!.resolve({ ctx, signal: new AbortController().signal })
    expect(r1?.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-one' })
    expect(r1?.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    tok = 'sk-ant-oat01-two'
    expect((await p.auth.apiKey!.resolve({ ctx, signal: new AbortController().signal }))?.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe('sk-ant-oat01-two')
    tok = undefined
    expect((await p.auth.apiKey!.resolve({ ctx, signal: new AbortController().signal }))?.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
    expect(p.refreshModels).toBeUndefined()
  })
  it('login mode (no token): config dir env, no token; check asks the CLI status', async () => {
    let ok = true, calls = 0
    const p = wrapClaudeProvider(createClaudeCodeProvider(), async () => undefined, '/d/claude', async () => { calls++; return ok })
    const ctx = { env: async () => undefined, fileExists: async () => false }
    const r = await p.auth.apiKey!.resolve({ ctx, signal: new AbortController().signal })
    expect(r?.env).toEqual({ CLAUDE_CONFIG_DIR: '/d/claude', DISABLE_AUTOUPDATER: '1' })
    expect(await p.auth.apiKey!.check!({ ctx, signal: new AbortController().signal })).toBeDefined()
    await p.auth.apiKey!.check!({ ctx, signal: new AbortController().signal })
    expect(calls).toBe(1) // cached
    ok = false
    const q = wrapClaudeProvider(createClaudeCodeProvider(), async () => undefined, '/d/claude', async () => ok)
    expect(await q.auth.apiKey!.check!({ ctx, signal: new AbortController().signal })).toBeUndefined()
    expect(p.getModels().length).toBeGreaterThan(0)
  })
})
