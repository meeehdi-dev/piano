import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai'
import { Effect, Layer, ManagedRuntime, Stream } from 'effect'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Agent } from '../server/services/Agent'
import { ClaudeProvider } from '../server/services/ClaudeProvider'
import { AppConfig, loadConfigFrom } from '../server/services/Config'
import { Crypto } from '../server/services/Crypto'
import { Db, makeDb, migrate } from '../server/services/Db'
import { DatabaseSync } from 'node:sqlite'
import { ModelAccess } from '../server/services/ModelAccess'

let dir = ''
const key = randomBytes(32).toString('base64')
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'piano-agent-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const makeRuntime = (faux: ReturnType<typeof fauxProvider>, lease = { waitMs: 10_000, pollMs: 50, renewMs: 100, ttlMs: 1000 }, openStorage?: () => Promise<never>) => {
  const config = Layer.effect(AppConfig, loadConfigFrom({
    DATA_DIR: dir, BETTER_AUTH_SECRET: 'a'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000', CREDENTIALS_KEY: key,
  }))
  const base = Layer.mergeAll(Db.layer, Crypto.layer).pipe(Layer.provideMerge(config))
  const services = Layer.mergeAll(ModelAccess.layer, Layer.succeed(ClaudeProvider, ClaudeProvider.of({ available: false, register: () => Effect.void }))).pipe(Layer.provideMerge(base))
  return ManagedRuntime.make(Agent.make({ lease, providers: () => [faux.provider], openStorage }).pipe(Layer.provideMerge(services)))
}

describe('agent', () => {
  it('answers a submission, survives close/reopen, hands the lease over', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('Hello there')])
    const model = { provider: faux.provider.id, modelId: faux.getModel().id }

    const rt1 = makeRuntime(faux)
    const id = await rt1.runPromise(Effect.gen(function*() {
      const a = yield* Agent
      const id = yield* a.createChat({ model })
      yield* a.submit(id, 'hi', 'req-1')
      yield* a.submit(id, 'hi', 'req-1') // idempotent
      yield* a.waitIdle(id)
      return id
    }))
    const first = await rt1.runPromise(Agent.use((a) => a.entries(id, { limit: 10 })))
    const texts = JSON.stringify(first.entries)
    expect(texts).toContain('Hello there')
    expect(first.entries.filter((e) => e.kind === 'pi.user')).toHaveLength(1)
    expect(first.hasMore).toBe(false)

    // watch: first value carries the entries
    const views = await rt1.runPromise(Agent.use((a) => a.watch(id).pipe(Stream.take(1), Stream.runCollect)))
    expect(views[0]!.entries.length).toBe(first.entries.length)

    // second runtime blocks on the lease until the first is disposed
    const rt2 = makeRuntime(faux)
    let acquired = false
    const pending = rt2.runPromise(Agent.use((a) => a.entries(id, { limit: 10 }))).then((r) => { acquired = true; return r })
    await new Promise((r) => setTimeout(r, 400))
    expect(acquired).toBe(false)
    await rt1.dispose()
    const again = await pending
    expect(JSON.stringify(again.entries)).toContain('Hello there')
    expect(await rt2.runPromise(Agent.use((a) => a.entries('999999', { limit: 1 })).pipe(Effect.flip)).then((e) => e._tag)).toBe('NotFound')
    await rt2.dispose()
  })

  it('lists models and validates through the provider', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('ok')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      const access = yield* ModelAccess
      const a = yield* Agent
      expect(yield* a.listModels()).toEqual([])
      yield* access.set({ userId: 'u1', kind: 'api_key', provider: faux.provider.id, modelId: faux.getModel().id, secret: 'k' })
      expect((yield* a.listModels()).map((m) => m.modelId)).toContain(faux.getModel().id)
      yield* a.validate({ kind: 'api_key', provider: faux.provider.id, secret: 'k', modelId: faux.getModel().id })
      const bad = yield* a.validate({ kind: 'api_key', provider: faux.provider.id, secret: 'k', modelId: 'nope' }).pipe(Effect.flip)
      expect(bad.reason).toBe('model_not_found')
      const claude = yield* a.validate({ kind: 'claude_code', secret: 'tok', modelId: 'x' }).pipe(Effect.flip)
      expect(claude.reason).toBe('unavailable')
    }))
    await rt.dispose()
  })

  it('renewals move expires_at forward', async () => {
    const rt = makeRuntime(fauxProvider())
    const read = () => rt.runPromise(Db.use((db) => db.get<{ expires_at: number }>('SELECT expires_at FROM agent_lease WHERE id = 1')))
    await rt.runPromise(Agent.use((a) => a.entries('1', { limit: 1 }).pipe(Effect.ignore)))
    const a = (await read())!.expires_at
    await new Promise((r) => setTimeout(r, 350))
    expect((await read())!.expires_at).toBeGreaterThan(a)
    await rt.dispose()
  })

  it('a failed harness open releases the lease', async () => {
    const rt = makeRuntime(fauxProvider(), undefined, () => Promise.reject(new Error('boom')))
    const e = await rt.runPromise(Agent.use((a) => a.entries('1', { limit: 1 })).pipe(Effect.flip))
    expect(e._tag).toBe('AgentError')
    const row = await rt.runPromise(Db.use((db) => db.get('SELECT * FROM agent_lease WHERE id = 1')))
    expect(row).toBeUndefined()
    await rt.dispose()
  })
})

describe('migrate', () => {
  it('is safe to run twice and adds the chat columns', () => {
    const db = new DatabaseSync(':memory:')
    migrate(db)
    migrate(db)
    const cols = (db.prepare('PRAGMA table_info(chat)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['title_auto', 'run_started_at', 'run_ended_at', 'seen_at', 'model_provider', 'model_id', 'thinking_level']))
    expect(makeDb(db).raw).toBe(db)
  })
})
