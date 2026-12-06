import { Effect, Layer, ManagedRuntime, Redacted } from 'effect'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeLogin, parseFailure, parseToken, parseUrl, validCode, type SpawnFn } from '../server/services/ClaudeLogin'
import { claudeEnv, wrapClaudeProvider } from '../server/services/ClaudeProvider'
import { AppConfig, loadConfigFrom } from '../server/services/Config'
import { createClaudeCodeProvider } from '@piano/pi-claude-code'

const URL_ = 'https://claude.ai/oauth/authorize?abcDEF123_-abcDEF123_-abcDEF123_-abcDEF123_-xyz'
const TOKEN = 'sk-ant-oat01-' + 'AbC123_-xYz'.repeat(10)
const banner = `\x1b7\x1b[r\x1b[?25hWelcome\x1b[9Gto\x1b[12GClaude\r\r\n\x1b]11;?\x07\x1b[c\x1b[2GBrowser\x1b[10Gdidn't\x1b[17Gopen?\r\r\n`
const withUrl = `${banner}\x1b]8;id=1kkdg1q;${URL_}\x07${URL_}\x1b]8;;\x07\r\r\n\x1b[2GPaste\x1b[8Gcode\r\r\n`
const rejected = `\x1b[4GOAuth error: That code\x1b[27Gwasn't\x1b[34Gaccepted.\x1b[44GIt\x1b[47Gmay\r\r\n\x1b[2GPress\x1b[8GEnter\x1b[14Gto\x1b[17Gretry\r\r\n`

describe('parsers', () => {
  it('extracts the URL from OSC-8 and from plain ANSI text', () => {
    expect(parseUrl(withUrl)).toBe(URL_)
    expect(parseUrl(`x\x1b[1m${URL_}\x1b[0m\r\n`)).toBe(URL_)
    expect(parseUrl(banner)).toBeUndefined()
  })
  it('extracts the token, also across wrapped lines and ANSI', () => {
    expect(parseToken(`Your OAuth token (valid for 1 year):\r\n\r\n${TOKEN}\r\n\r\nStore it securely\r\n`)).toBe(TOKEN)
    const a = TOKEN.slice(0, 50), b = TOKEN.slice(50, 90), c = TOKEN.slice(90)
    expect(parseToken(`\x1b[2G${a}\r\n${b}\r\n\x1b[1m${c}\x1b[0m\r\n\r\nStore it\r\n`)).toBe(TOKEN)
  })
  it('waits for the end of the token while it is still streaming', () => {
    expect(parseToken(`token:\r\n${TOKEN.slice(0, 40)}`)).toBeUndefined()
  })
  it('detects a rejected code but not the banner', () => {
    expect(parseFailure(rejected)).toBe('code_rejected')
    expect(parseFailure(withUrl)).toBeUndefined()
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
}

const setup = (opts: { timeoutMs?: number; finishTimeoutMs?: number; platform?: NodeJS.Platform; env?: Record<string, string> } = {}) => {
  const child = new FakeChild()
  const calls: Array<{ cmd: string; args: ReadonlyArray<string>; env: Record<string, string> }> = []
  const spawn: SpawnFn = (cmd, args, o) => { calls.push({ cmd, args, env: o.env }); return child as never }
  const cfg = Layer.effect(AppConfig, loadConfigFrom({ DATA_DIR: dir, BETTER_AUTH_SECRET: 'a'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000', CREDENTIALS_KEY: Buffer.alloc(32).toString('base64') }))
  const rt = ManagedRuntime.make(ClaudeLogin.make({ spawn, platform: opts.platform ?? 'linux', timeoutMs: opts.timeoutMs, finishTimeoutMs: opts.finishTimeoutMs, submitDelayMs: 20, env: { PATH: '/bin', ANTHROPIC_API_KEY: 'sk-x', ...opts.env } }).pipe(Layer.provideMerge(cfg)))
  const login = <A, E>(f: (l: typeof ClaudeLogin.Service) => Effect.Effect<A, E>) => rt.runPromise(ClaudeLogin.use(f))
  const flip = <A, E>(f: (l: typeof ClaudeLogin.Service) => Effect.Effect<A, E>) => rt.runPromise(ClaudeLogin.use((l) => Effect.flip(f(l))))
  return { child, calls, rt, login, flip }
}
const tmpEntries = () => (existsSync(join(dir, 'tmp')) ? readdirSync(join(dir, 'tmp')) : [])

describe('ClaudeLogin', () => {
  it('start → url, finish feeds code and returns token; cleans up', async () => {
    const t = setup()
    const p = t.login((l) => l.start())
    t.child.stdout.write(withUrl)
    expect(await p).toEqual({ url: URL_ })
    expect(t.calls[0]).toMatchObject({ cmd: 'script', args: ['-qfc', 'claude setup-token', '/dev/null'] })
    expect(t.calls[0]!.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(t.calls[0]!.env.COLUMNS).toBe('500')
    expect(tmpEntries()).toHaveLength(1)
    const f = t.login((l) => l.finish('abc#def'))
    await new Promise((r) => setTimeout(r, 5))
    expect(t.child.writes).toEqual(['abc#def'])
    await new Promise((r) => setTimeout(r, 40))
    expect(t.child.writes).toEqual(['abc#def', '\r'])
    t.child.stdout.write(`token:\r\n${TOKEN}\r\n\r\n`)
    expect(Redacted.value(await f)).toBe(TOKEN)
    expect(t.child.killed).toBe(true)
    expect(tmpEntries()).toHaveLength(0)
    await t.rt.dispose()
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
    expect(Object.keys(t.calls[0]!.env).sort()).toEqual(['CLAUDE_CONFIG_DIR', 'COLUMNS', 'DISABLE_AUTOUPDATER', 'HOME', 'LANG', 'LINES', 'PATH', 'TERM'])
    await t.rt.dispose()
    expect(t.child.killed).toBe(true) // dispose kills the pending process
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
    expect(await p.auth.apiKey!.resolve({ ctx, signal: new AbortController().signal })).toBeUndefined()
    expect(p.refreshModels).toBeUndefined()
    expect(p.getModels().length).toBeGreaterThan(0)
  })
})
