import { Effect, Exit, Option, Redacted } from 'effect'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfigFrom } from '../server/services/Config'
import { CryptoError, makeCrypto } from '../server/services/Crypto'
import { migrate, openDb } from '../server/services/Db'

const run = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => {
  const exit = await Effect.runPromiseExit(e)
  expect(Exit.isFailure(exit)).toBe(true)
  return Exit.isFailure(exit) ? exit.cause : undefined
}

describe('crypto', () => {
  const c = makeCrypto(randomBytes(32))
  it('round-trips', async () => {
    const out = await run(c.encrypt('sk-ant-oat01-secret', 'u1').pipe(Effect.flatMap((p) => c.decrypt(p, 'u1'))))
    expect(out.toString()).toBe('sk-ant-oat01-secret')
  })
  it('uses a fresh iv each time', async () => {
    const [a, b] = await run(Effect.all([c.encrypt('x'), c.encrypt('x')]))
    expect(a.equals(b)).toBe(false)
  })
  it('fails on tamper (ciphertext, tag, iv, version, truncation, aad)', async () => {
    const p = await run(c.encrypt('hello', 'u1'))
    for (const i of [p.length - 1, 14, 5]) {
      const t = Buffer.from(p)
      t[i] ^= 1
      const cause = await fail(c.decrypt(t, 'u1'))
      expect(JSON.stringify(cause)).toContain('auth_failed')
    }
    const v = Buffer.from(p)
    v[0] = 9
    expect(Exit.isFailure(await Effect.runPromiseExit(c.decrypt(v, 'u1')))).toBe(true)
    expect(Exit.isFailure(await Effect.runPromiseExit(c.decrypt(p.subarray(0, 10), 'u1')))).toBe(true)
    expect(Exit.isFailure(await Effect.runPromiseExit(c.decrypt(p, 'u2')))).toBe(true)
  })
  it('fails with the wrong key', async () => {
    const p = await run(c.encrypt('hello'))
    const err = await run(makeCrypto(randomBytes(32)).decrypt(p).pipe(Effect.flip))
    expect(err).toBeInstanceOf(CryptoError)
  })
})

describe('config', () => {
  const ok = {
    BETTER_AUTH_SECRET: 'a'.repeat(32),
    BETTER_AUTH_URL: 'http://localhost:3000/x',
    CREDENTIALS_KEY: randomBytes(32).toString('base64'),
  }
  it('loads valid env (base64 and hex), redacts secrets', async () => {
    const cfg = await run(loadConfigFrom(ok))
    expect(cfg.authUrl).toBe('http://localhost:3000')
    expect(Redacted.value(cfg.credentialsKey).length).toBe(32)
    expect(String(cfg.authSecret)).not.toContain('aaaa')
    expect(Option.isNone(cfg.setupToken)).toBe(true)
    const hex = randomBytes(32).toString('hex')
    const cfg2 = await run(loadConfigFrom({ ...ok, CREDENTIALS_KEY: hex, SETUP_TOKEN: 't' }))
    expect(Redacted.value(cfg2.credentialsKey).toString('hex')).toBe(hex)
    expect(Option.isSome(cfg2.setupToken)).toBe(true)
  })
  it('missing / invalid → ConfigInvalid naming variables, not values', async () => {
    const e = await run(loadConfigFrom({}).pipe(Effect.flip))
    expect(e._tag).toBe('ConfigInvalid')
    expect(e.message).toContain('CREDENTIALS_KEY is missing')
    const bad = await run(loadConfigFrom({ ...ok, CREDENTIALS_KEY: 'short-secret-value' }).pipe(Effect.flip))
    expect(bad.message).toContain('CREDENTIALS_KEY must be 32 bytes')
    expect(bad.message).not.toContain('short-secret-value')
  })
})

describe('db', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('migrations are idempotent; WAL, perms, pragmas', () => {
    dir = mkdtempSync(join(tmpdir(), 'piano-'))
    const data = join(dir, 'nested', 'data')
    let db: DatabaseSync = openDb(data)
    migrate(db)
    migrate(db)
    db.close()
    db = openDb(data)
    migrate(db)
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    expect(names).toEqual(expect.arrayContaining(['model_access', 'chat', 'agent_lease']))
    expect(db.prepare('PRAGMA journal_mode').get()).toMatchObject({ journal_mode: 'wal' })
    expect(db.prepare('PRAGMA busy_timeout').get()).toMatchObject({ timeout: 5000 })
    expect(db.prepare('PRAGMA foreign_keys').get()).toMatchObject({ foreign_keys: 1 })
    expect(statSync(data).mode & 0o777).toBe(0o700)
    db.close()
  })
})
