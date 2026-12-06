import { Effect, Layer, ManagedRuntime, Redacted } from 'effect'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppConfig, loadConfigFrom } from '../server/services/Config'
import { Crypto } from '../server/services/Crypto'
import { Db } from '../server/services/Db'
import { ModelAccess } from '../server/services/ModelAccess'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'piano-ma-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const rt = () => {
  const config = Layer.effect(AppConfig, loadConfigFrom({
    DATA_DIR: dir, BETTER_AUTH_SECRET: 'a'.repeat(32), BETTER_AUTH_URL: 'http://localhost:3000', CREDENTIALS_KEY: randomBytes(32).toString('base64'),
  }))
  return ManagedRuntime.make(ModelAccess.layer.pipe(Layer.provideMerge(Layer.mergeAll(Db.layer, Crypto.layer).pipe(Layer.provideMerge(config)))))
}

describe('model access', () => {
  it('get() never includes the secret; getSecret() round-trips; store serves api keys', async () => {
    const r = rt()
    await r.runPromise(Effect.gen(function*() {
      const m = yield* ModelAccess
      expect(yield* m.get()).toBeUndefined()
      yield* m.set({ userId: 'u1', kind: 'api_key', provider: 'openai', modelId: 'gpt', thinkingLevel: 'low', secret: 'sk-very-secret' })
      const info = yield* m.get()
      expect(JSON.stringify(info)).not.toContain('sk-very-secret')
      expect(info).toMatchObject({ kind: 'api_key', provider: 'openai', hasSecret: true })
      expect(Redacted.value((yield* m.getSecret())!)).toBe('sk-very-secret')
      expect(yield* Effect.promise(() => m.credentialStore.read('openai'))).toEqual({ type: 'api_key', key: 'sk-very-secret' })
      expect(yield* Effect.promise(() => m.credentialStore.read('anthropic'))).toBeUndefined()
      yield* Effect.sleep('5 millis')
      // update model only: secret kept
      yield* m.set({ userId: 'u1', kind: 'api_key', provider: 'openai', modelId: 'gpt-2' })
      expect(Redacted.value((yield* m.getSecret())!)).toBe('sk-very-secret')
      expect((yield* m.get())!.updatedAt).toBe(info!.updatedAt) // kept secret keeps its age
      // switching kind without a secret for api_key is refused
      expect((yield* m.set({ userId: 'u1', kind: 'api_key', provider: 'anthropic' }).pipe(Effect.flip))._tag).toBe('ModelAccessInvalid')
      yield* m.set({ userId: 'u1', kind: 'claude_code', secret: 'sk-ant-oat01-x' })
      expect(yield* Effect.promise(() => m.credentialStore.list())).toEqual([])
      yield* m.clear()
      expect(yield* m.get()).toBeUndefined()
    }))
    await r.dispose()
  })

  it('decrypt fails when the row is read under another user id (aad mismatch)', async () => {
    const r = rt()
    await r.runPromise(Effect.gen(function*() {
      const m = yield* ModelAccess
      const db = yield* Db
      yield* m.set({ userId: 'u1', kind: 'api_key', provider: 'openai', secret: 's' })
      yield* db.run("UPDATE model_access SET user_id = 'u2'")
      const e = yield* m.getSecret().pipe(Effect.flip)
      expect(e._tag).toBe('CryptoError')
    }))
    await r.dispose()
  })
})
