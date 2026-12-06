import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai'
import { Effect, Layer, ManagedRuntime, Stream } from 'effect'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Agent } from '../server/services/Agent'
import { Chats } from '../server/services/Chats'
import { ClaudeProvider } from '../server/services/ClaudeProvider'
import { AppConfig, loadConfigFrom } from '../server/services/Config'
import { Crypto } from '../server/services/Crypto'
import { Db } from '../server/services/Db'
import { ModelAccess } from '../server/services/ModelAccess'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'piano-chats-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const makeRuntime = (faux: ReturnType<typeof fauxProvider>) => {
  const config = Layer.effect(AppConfig, loadConfigFrom({
    DATA_DIR: dir, BETTER_AUTH_SECRET: 'a'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000', CREDENTIALS_KEY: randomBytes(32).toString('base64'),
  }))
  const base = Layer.mergeAll(Db.layer, Crypto.layer).pipe(Layer.provideMerge(config))
  const services = Layer.mergeAll(ModelAccess.layer, Layer.succeed(ClaudeProvider, ClaudeProvider.of({ available: false, register: () => Effect.void }))).pipe(Layer.provideMerge(base))
  return ManagedRuntime.make(Agent.make({ providers: () => [faux.provider] }).pipe(Layer.provideMerge(services)))
}
const RID = '123e4567-e89b-42d3-a456-426614174000'

describe('Chats', () => {
  it('create → send → entries → watch(since) → delete; ownership + 404', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('One'), fauxAssistantMessage('Two')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      // no model access → 400
      expect((yield* Chats.create('u1').pipe(Effect.flip))._tag).toBe('BadRequest')
      yield* (yield* ModelAccess).set({ userId: 'u1', kind: 'api_key', provider: faux.provider.id, modelId: faux.getModel().id, secret: 'k' })

      const { id } = yield* Chats.create('u1', 'Hello world')
      expect((yield* Chats.list('u1'))[0]).toMatchObject({ id, title: 'Hello world' })
      expect(yield* Chats.list('u2')).toEqual([])
      expect((yield* Chats.get('u2', id).pipe(Effect.flip))._tag).toBe('NotFound')
      expect((yield* Chats.get('u1', 'missing').pipe(Effect.flip))._tag).toBe('NotFound')
      expect((yield* Chats.send('u1', id, 'x', 'bad').pipe(Effect.flip))._tag).toBe('BadRequest')

      const agent = yield* Agent
      const conv = (yield* (yield* Db).get<{ conversation_id: string }>('SELECT conversation_id FROM chat WHERE id = ?', id))!.conversation_id
      yield* agent.waitIdle(conv)
      const page = yield* Chats.entries('u1', id, { limit: 10 })
      expect(page.messages.map((m) => [m.role, m.parts[0]?.type === 'text' ? m.parts[0].text : ''])).toEqual([['user', 'Hello world'], ['assistant', 'One']])
      expect(page.hasMore).toBe(false)

      // reconnect from the last id: no duplicates; a new message arrives exactly once
      const last = page.messages.at(-1)!.id
      const first = yield* Chats.watch('u1', id, last).pipe(Stream.take(1), Stream.runCollect)
      expect(first[0]!.messages).toEqual([])
      expect(first[0]!.live.status).toBe('idle')
      yield* Chats.send('u1', id, 'again', RID)
      yield* agent.waitIdle(conv)
      const after = yield* Chats.watch('u1', id, last).pipe(Stream.take(1), Stream.runCollect)
      expect(after[0]!.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
      expect(after[0]!.messages.every((m) => m.id > last)).toBe(true)

      yield* Chats.remove('u1', id)
      expect((yield* Chats.entries('u1', id, { limit: 1 }).pipe(Effect.flip))._tag).toBe('NotFound')
    }))
    await rt.dispose()
  })
})

const setup = (faux: ReturnType<typeof fauxProvider>) =>
  Effect.gen(function*() {
    yield* (yield* ModelAccess).set({ userId: 'u1', kind: 'api_key', provider: faux.provider.id, modelId: faux.models[0].id, secret: 'k' })
  })
const convOf = (id: string) => Effect.gen(function*() { return (yield* (yield* Db).get<{ conversation_id: string }>('SELECT conversation_id FROM chat WHERE id = ?', id))!.conversation_id })
const poll = <A>(f: Effect.Effect<A>, ok: (a: A) => boolean) =>
  Effect.gen(function*() {
    for (let i = 0; i < 100; i++) { const a = yield* f; if (ok(a)) return a; yield* Effect.sleep('50 millis') }
    return yield* f
  })
const status = (id: string) => Chats.list('u1').pipe(Effect.map((l) => l.find((c) => c.id === id)!.status))
const titleOf = (id: string) => Chats.get('u1', id).pipe(Effect.map((c) => c.title))

describe('Chats run tracking + title', () => {
  it('send → running → done → seen → idle; AI title once; never overwrites manual', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('One'), fauxAssistantMessage('"Greeting talk."'), fauxAssistantMessage('Two')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1', 'Hello world')
      expect(yield* poll(status(id), (s) => s === 'done')).toBe('done')
      expect(yield* poll(titleOf(id), (t) => t !== 'Hello world')).toBe('Greeting talk')
      yield* Chats.seen('u1', id)
      expect(yield* status(id)).toBe('idle')
      expect((yield* Chats.seen('u2', id).pipe(Effect.flip))._tag).toBe('NotFound')
      // title_auto = 0 now: the second run leaves the title alone and uses no more responses
      yield* Chats.send('u1', id, 'again', RID)
      yield* poll(status(id), (s) => s === 'done')
      expect(yield* titleOf(id)).toBe('Greeting talk')
      expect(faux.getPendingResponseCount()).toBe(0)
    }))
    await rt.dispose()
  })

  it('a failed title call keeps the fallback title and retries after the next run', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('One'), fauxAssistantMessage('""'), fauxAssistantMessage('Two'), fauxAssistantMessage('Second try')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1', 'Hello world')
      yield* poll(status(id), (s) => s === 'done')
      yield* Effect.sleep('300 millis')
      expect(yield* titleOf(id)).toBe('Hello world')
      expect((yield* (yield* Db).get<{ title_auto: number }>('SELECT title_auto FROM chat WHERE id = ?', id))!.title_auto).toBe(1)
      yield* Chats.send('u1', id, 'again', RID)
      expect(yield* poll(titleOf(id), (t) => t !== 'Hello world')).toBe('Second try')
    }))
    await rt.dispose()
  })

  it('a send during a slow title call is still tracked to done', async () => {
    const faux = fauxProvider()
    const slow = async () => { await new Promise((r) => setTimeout(r, 600)); return fauxAssistantMessage('Slow title') }
    faux.setResponses([fauxAssistantMessage('One'), slow, fauxAssistantMessage('Two'), fauxAssistantMessage('Later title')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1', 'Hello world')
      yield* poll(status(id), (s) => s === 'done')
      yield* Effect.sleep('150 millis') // the slow title call is now in flight
      yield* Chats.send('u1', id, 'again', RID)
      expect(yield* status(id)).toBe('running')
      expect(yield* poll(status(id), (s) => s === 'done')).toBe('done')
      expect(yield* poll(titleOf(id), (t) => t !== 'Hello world')).toMatch(/title$/) // first title wins (title_auto guard)
    }))
    await rt.dispose()
  })

  it('a stale waiter does not mark a newer run ended', async () => {
    const faux = fauxProvider()
    faux.setResponses([async () => { await new Promise((r) => setTimeout(r, 300)); return fauxAssistantMessage('One') }, fauxAssistantMessage('T')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1', 'Hello world')
      const db = yield* Db
      // a newer run "starts" while the first waiter is still waiting
      const newer = Date.now() + 60_000
      yield* db.run('UPDATE chat SET run_started_at = ? WHERE id = ?', newer, id)
      yield* Effect.sleep('600 millis')
      // the stale waiter's end (written at "now", before the newer start) must not count for the newer run
      expect(yield* status(id)).toBe('running')
    }))
    await rt.dispose()
  })

  it('list restarts tracking for a chat still marked running', async () => {
    const faux = fauxProvider()
    faux.setResponses([fauxAssistantMessage('One'), fauxAssistantMessage('T')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1')
      const conv = yield* convOf(id)
      yield* (yield* Agent).submit(conv, 'hi', RID)
      yield* (yield* Db).run('UPDATE chat SET run_started_at = ? WHERE id = ?', Date.now(), id)
      expect(yield* status(id)).toBe('running')
      expect(yield* poll(status(id), (s) => s === 'done')).toBe('done')
    }))
    await rt.dispose()
  })
})

describe('Chats models', () => {
  const faux2 = () => fauxProvider({ models: [{ id: 'm-a' }, { id: 'm-b', reasoning: true }] })

  it('create with/without model; setModel validates and applies to the next turn; 404', async () => {
    const faux = faux2()
    const seen: string[] = []
    const reply = (t: string) => (_c: unknown, _o: unknown, _s: unknown, m: { id: string }) => { seen.push(m.id); return fauxAssistantMessage(t) }
    faux.setResponses([reply('A1'), fauxAssistantMessage('Title'), reply('B1'), reply('B2')])
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const p = faux.provider.id
      expect((yield* Chats.create('u1', undefined, { provider: p, modelId: 'nope' }).pipe(Effect.flip))._tag).toBe('BadRequest')
      expect((yield* Chats.create('u1', undefined, { provider: p, modelId: 'm-a', thinkingLevel: 'high' }).pipe(Effect.flip))._tag).toBe('BadRequest')

      const { id: def } = yield* Chats.create('u1')
      expect((yield* Chats.get('u1', def)).model).toEqual({ provider: p, modelId: 'm-a' })

      const { id } = yield* Chats.create('u1', 'hi', { provider: p, modelId: 'm-b', thinkingLevel: 'low' })
      expect((yield* Chats.get('u1', id)).model).toEqual({ provider: p, modelId: 'm-b', thinkingLevel: 'low' })
      expect((yield* (yield* Agent).agentOf(yield* convOf(id))).thinkingLevel).toBe('low')
      yield* poll(status(id), (s) => s === 'done')
      yield* poll(titleOf(id), (t) => t !== 'hi')
      expect(seen[0]).toBe('m-b')

      expect((yield* Chats.setModel('u1', id, { provider: p, modelId: 'zzz' }).pipe(Effect.flip))._tag).toBe('BadRequest')
      expect((yield* Chats.setModel('u1', id, { provider: p, modelId: 'm-a', thinkingLevel: 'high' }).pipe(Effect.flip))._tag).toBe('BadRequest')
      expect((yield* Chats.setModel('u2', id, { provider: p, modelId: 'm-a' }).pipe(Effect.flip))._tag).toBe('NotFound')
      expect(yield* Chats.setModel('u1', id, { provider: p, modelId: 'm-a' })).toEqual({ provider: p, modelId: 'm-a' })
      expect((yield* Chats.get('u1', id)).model).toEqual({ provider: p, modelId: 'm-a' })

      yield* Chats.send('u1', id, 'next', RID)
      yield* (yield* Agent).waitIdle(yield* convOf(id))
      expect(seen[1]).toBe('m-a')
    }))
    await rt.dispose()
  })

  it('backfills NULL model columns from the durable agent', async () => {
    const faux = faux2()
    const rt = makeRuntime(faux)
    await rt.runPromise(Effect.gen(function*() {
      yield* setup(faux)
      const { id } = yield* Chats.create('u1', undefined, { provider: faux.provider.id, modelId: 'm-b', thinkingLevel: 'medium' })
      yield* (yield* Db).run('UPDATE chat SET model_provider = NULL, model_id = NULL, thinking_level = NULL WHERE id = ?', id)
      expect((yield* Chats.get('u1', id)).model).toEqual({ provider: faux.provider.id, modelId: 'm-b', thinkingLevel: 'medium' })
      expect(yield* (yield* Db).get('SELECT model_id, thinking_level FROM chat WHERE id = ?', id)).toMatchObject({ model_id: 'm-b', thinking_level: 'medium' })
    }))
    await rt.dispose()
  })
})
