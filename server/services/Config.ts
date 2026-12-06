import { Config, ConfigProvider, Context, Effect, Layer, Option, Redacted, Schema } from 'effect'
import { resolve } from 'node:path'

/** Missing or invalid environment. `message` names variables only, never values. */
export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()('ConfigInvalid', {
  message: Schema.String,
}) {}

export interface AppConfigShape {
  /** Absolute path. */
  readonly dataDir: string
  readonly authSecret: Redacted.Redacted<string>
  /** Origin only (scheme + host + port). */
  readonly authUrl: string
  /** 32 raw bytes. */
  readonly credentialsKey: Redacted.Redacted<Buffer>
  /** Setup/recovery mode switch (see PLAN.md). */
  readonly setupToken: Option.Option<Redacted.Redacted<string>>
}

export class AppConfig extends Context.Service<AppConfig, AppConfigShape>()('piano/services/Config') {
  static readonly layer = Layer.effect(AppConfig, Effect.suspend(() => loadConfig))
}

/** 32 bytes as 64 hex chars or standard base64 (44 chars). */
export const parseKey = (raw: string): Buffer | undefined => {
  const s = raw.trim()
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex')
  if (/^[A-Za-z0-9+/]{43}=?$/.test(s)) return Buffer.from(s, 'base64')
  return undefined
}

const opt = (name: string) => Config.option(Config.String(name))

/** Reads the current ConfigProvider (process.env by default). Tests provide `ConfigProvider.fromEnvRecord`. */
export const loadConfig: Effect.Effect<AppConfigShape, ConfigInvalid> = Effect.gen(function*() {
  const [dataDir, secret, url, key, token] = yield* Config.all([
    opt('DATA_DIR'),
    opt('BETTER_AUTH_SECRET'),
    opt('BETTER_AUTH_URL'),
    opt('CREDENTIALS_KEY'),
    opt('SETUP_TOKEN'),
  ]).pipe(Effect.mapError(() => new ConfigInvalid({ message: 'Environment could not be read' })))

  const problems: Array<string> = []
  const need = (name: string, v: Option.Option<string>) => {
    const s = Option.getOrUndefined(v)?.trim()
    if (!s) problems.push(`${name} is missing`)
    return s
  }
  const authSecret = need('BETTER_AUTH_SECRET', secret)
  if (authSecret && authSecret.length < 32) problems.push('BETTER_AUTH_SECRET must be at least 32 characters')
  const urlRaw = need('BETTER_AUTH_URL', url)
  const authUrl = urlRaw && URL.canParse(urlRaw) ? new URL(urlRaw).origin : undefined
  if (urlRaw && !authUrl) problems.push('BETTER_AUTH_URL is not a valid URL')
  const tokenRaw = Option.getOrUndefined(token)?.trim()
  if (tokenRaw && tokenRaw.length < 16) problems.push('SETUP_TOKEN must be at least 16 characters')
  const keyRaw = need('CREDENTIALS_KEY', key)
  const credentialsKey = keyRaw ? parseKey(keyRaw) : undefined
  if (keyRaw && !credentialsKey) problems.push('CREDENTIALS_KEY must be 32 bytes as base64 or hex')

  if (problems.length > 0 || !authSecret || !authUrl || !credentialsKey) {
    return yield* new ConfigInvalid({ message: problems.join('; ') })
  }
  return {
    dataDir: resolve(Option.getOrUndefined(dataDir)?.trim() || './data'),
    authSecret: Redacted.make(authSecret),
    authUrl,
    credentialsKey: Redacted.make(credentialsKey),
    setupToken: Option.flatMap(token, (t) => (t.trim() ? Option.some(Redacted.make(t.trim())) : Option.none())),
  }
})

/** Test helper: load config from a plain record instead of process.env. */
export const loadConfigFrom = (env: Record<string, string | undefined>) =>
  loadConfig.pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env)))
