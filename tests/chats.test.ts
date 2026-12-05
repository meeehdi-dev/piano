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
