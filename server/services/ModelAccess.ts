import type { Credential, CredentialInfo, CredentialStore } from '@earendil-works/pi-ai'
import { Context, Effect, Layer, Redacted, Schema } from 'effect'
import { Crypto, type CryptoError } from './Crypto'
import { Db, type DbError } from './Db'

export type AccessKind = 'api_key' | 'claude_code'

/** Metadata only. The secret never appears here. */
export interface ModelAccessInfo {
  readonly userId: string
  readonly kind: AccessKind
  readonly provider: string | null
  readonly modelId: string | null
  readonly thinkingLevel: string | null
  readonly hasSecret: boolean
  /** Claude plan from `claude auth status` (login mode). */
  readonly plan: string | null
  readonly updatedAt: number
}

export interface ModelAccessInput {
  readonly userId: string
  readonly kind: AccessKind
  readonly provider?: string | null
  readonly modelId?: string | null
  readonly thinkingLevel?: string | null
  /** Omit to keep the stored secret (only when kind and provider are unchanged). `null` = none (Claude login mode: the CLI owns the credentials). */
  readonly secret?: string | null
  /** Omit to keep the stored plan (same rule as the secret). */
  readonly plan?: string | null
}

export class ModelAccessInvalid extends Schema.TaggedError<ModelAccessInvalid>()('ModelAccessInvalid', {
  message: Schema.String,
}) {}

interface Row {
  user_id: string
  kind: AccessKind
  provider: string | null
  model_id: string | null
  thinking_level: string | null
  secret_enc: Uint8Array | null
  plan: string | null
  updated_at: number
}

export interface ModelAccessShape {
  readonly get: () => Effect.Effect<ModelAccessInfo | undefined, DbError>
  readonly set: (input: ModelAccessInput) => Effect.Effect<void, DbError | ModelAccessInvalid>
  readonly clear: () => Effect.Effect<void, DbError>
  /** Internal: for Agent / ClaudeProvider only. Never return it from an API. */
  readonly getSecret: () => Effect.Effect<Redacted.Redacted<string> | undefined, DbError | CryptoError>
  /** pi-ai store: serves the stored key for api_key kinds only. Read-only (modify never persists). */
  readonly credentialStore: CredentialStore
}

const info = (r: Row): ModelAccessInfo => ({
  userId: r.user_id,
  kind: r.kind,
  provider: r.provider,
  modelId: r.model_id,
  thinkingLevel: r.thinking_level,
  hasSecret: r.secret_enc !== null,
  plan: r.plan,
  updatedAt: r.updated_at,
})

export class ModelAccess extends Context.Service<ModelAccess, ModelAccessShape>()('piano/services/ModelAccess') {
  static readonly layer = Layer.effect(
    ModelAccess,
    Effect.gen(function*() {
      const db = yield* Db
      const crypto = yield* Crypto
      const row = db.get<Row>('SELECT * FROM model_access ORDER BY updated_at DESC LIMIT 1')

      const getSecret: ModelAccessShape['getSecret'] = () =>
        Effect.gen(function*() {
          const r = yield* row
          if (!r?.secret_enc) return undefined
          const plain = yield* crypto.decrypt(r.secret_enc, r.user_id)
          return Redacted.make(plain.toString('utf8'))
        })

      const set: ModelAccessShape['set'] = (i) =>
        Effect.gen(function*() {
          const prev = yield* row
          const keep = i.secret === undefined && prev?.user_id === i.userId && prev.kind === i.kind &&
            (prev.provider ?? null) === (i.provider ?? null)
          if ((i.secret === undefined || i.secret === null) && !keep && i.kind === 'api_key') {
            return yield* new ModelAccessInvalid({ message: 'An API key is required' })
          }
          const enc = typeof i.secret === 'string' ? yield* crypto.encrypt(i.secret, i.userId) : keep ? prev!.secret_enc : null
          const plan = i.plan !== undefined ? i.plan : keep ? prev!.plan : null
          yield* db.run('DELETE FROM model_access WHERE user_id <> ?', i.userId)
          yield* db.run(
            `INSERT INTO model_access (user_id, kind, provider, model_id, thinking_level, secret_enc, plan, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET kind = excluded.kind, provider = excluded.provider,
               model_id = excluded.model_id, thinking_level = excluded.thinking_level,
               secret_enc = excluded.secret_enc, plan = excluded.plan, updated_at = excluded.updated_at`,
            i.userId, i.kind, i.provider ?? null, i.modelId ?? null, i.thinkingLevel ?? null, enc, plan, keep ? prev!.updated_at : Date.now(),
          )
        })

      const credentialStore: CredentialStore = {
        read: (providerId) =>
          Effect.runPromise(
            Effect.gen(function*() {
              const r = yield* row
              if (r?.kind !== 'api_key' || r.provider !== providerId) return undefined
              const s = yield* getSecret()
              return s ? ({ type: 'api_key', key: Redacted.value(s) } satisfies Credential) : undefined
            }),
          ),
        list: () =>
          Effect.runPromise(
            row.pipe(Effect.map((r): ReadonlyArray<CredentialInfo> =>
              r?.kind === 'api_key' && r.provider && r.secret_enc ? [{ providerId: r.provider, type: 'api_key' }] : []
            )),
          ),
        // API keys never refresh; writes go through ModelAccess.set.
        modify: async (providerId, fn) => fn(await credentialStore.read(providerId)),
        delete: async () => {},
      }

      return ModelAccess.of({
        get: () => row.pipe(Effect.map((r) => (r ? info(r) : undefined))),
        set,
        clear: () => db.run('DELETE FROM model_access').pipe(Effect.asVoid),
        getSecret,
        credentialStore,
      })
    }),
  )
}
