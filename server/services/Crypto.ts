import { Context, Effect, Layer, Redacted, Schema } from 'effect'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { AppConfig } from './Config'

/** `reason` is deliberately coarse; never includes key or plaintext. */
export class CryptoError extends Schema.TaggedError<CryptoError>()('CryptoError', {
  reason: Schema.Literals(['invalid_payload', 'auth_failed', 'unsupported_version']),
}) {}

// Payload layout: version(1) | iv(12) | tag(16) | ciphertext
const VERSION = 1
const IV = 12
const TAG = 16

export interface CryptoShape {
  /** `aad` (e.g. the owning user id) is authenticated but not stored; pass the same value to decrypt. */
  readonly encrypt: (plaintext: Uint8Array | string, aad?: string) => Effect.Effect<Buffer>
  readonly decrypt: (payload: Uint8Array, aad?: string) => Effect.Effect<Buffer, CryptoError>
}

export const makeCrypto = (key: Uint8Array): CryptoShape => ({
  encrypt: (plaintext, aad) =>
    Effect.sync(() => {
      const iv = randomBytes(IV)
      const c = createCipheriv('aes-256-gcm', key, iv)
      c.setAAD(Buffer.concat([Buffer.of(VERSION), Buffer.from(aad ?? '')]))
      const ct = Buffer.concat([c.update(plaintext as string), c.final()])
      return Buffer.concat([Buffer.of(VERSION), iv, c.getAuthTag(), ct])
    }),
  decrypt: (payload, aad) =>
    Effect.gen(function*() {
      if (payload.length < 1 + IV + TAG) return yield* new CryptoError({ reason: 'invalid_payload' })
      if (payload[0] !== VERSION) return yield* new CryptoError({ reason: 'unsupported_version' })
      const buf = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength)
      return yield* Effect.try({
        try: () => {
          const d = createDecipheriv('aes-256-gcm', key, buf.subarray(1, 1 + IV))
          d.setAAD(Buffer.concat([Buffer.of(VERSION), Buffer.from(aad ?? '')]))
          d.setAuthTag(buf.subarray(1 + IV, 1 + IV + TAG))
          return Buffer.concat([d.update(buf.subarray(1 + IV + TAG)), d.final()])
        },
        catch: () => new CryptoError({ reason: 'auth_failed' }),
      })
    }),
})

export class Crypto extends Context.Service<Crypto, CryptoShape>()('piano/services/Crypto') {
  static readonly layer = Layer.effect(
    Crypto,
    Effect.gen(function*() {
      const config = yield* AppConfig
      return Crypto.of(makeCrypto(Redacted.value(config.credentialsKey)))
    }),
  )
}
