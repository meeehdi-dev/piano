import { Config, ConfigProvider, Context, Effect, Layer, Option, Schema } from 'effect'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** Invalid environment. `message` names variables only, never values. */
export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()('ConfigInvalid', {
  message: Schema.String,
}) {}

export interface AppConfigShape {
  /** Absolute. Holds piano.sqlite; created 0700. */
  readonly dataDir: string
  /** Absolute path of the pi launcher. */
  readonly piBin: string
  /** Tailscale login allowed in by `access.ts`. */
  readonly owner: string
  /** Allowed `Host` / `Origin` hosts (lowercase, with port if non-default). */
  readonly hosts: ReadonlyArray<string>
  /** Absolute. Sessions whose cwd is this folder form the "Chats" bucket. */
  readonly chatsCwd: string
}

export class AppConfig extends Context.Service<AppConfig, AppConfigShape>()('piano/services/Config') {
  static readonly layer = Layer.effect(
    AppConfig,
    Effect.suspend(() => loadConfig),
  )
}

/** Expands a leading `~` and makes the path absolute. */
const expandPath = (p: string, home = homedir()): string =>
  resolve(p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p)

const opt = (name: string) => Config.option(Config.String(name))

/** Reads the current ConfigProvider (process.env by default). Tests provide `ConfigProvider.fromEnvRecord`. */
export const loadConfig: Effect.Effect<AppConfigShape, ConfigInvalid> = Effect.gen(function* () {
  const [dataDir, piBin, owner, hosts, chatsCwd] = yield* Config.all([
    opt('DATA_DIR'),
    opt('PI_BIN'),
    opt('PIANO_OWNER'),
    opt('PIANO_HOSTS'),
    opt('PIANO_CHATS_CWD'),
  ]).pipe(Effect.mapError(() => new ConfigInvalid({ message: 'Environment could not be read' })))

  const get = (v: Option.Option<string>, fallback: string) => Option.getOrUndefined(v)?.trim() || fallback
  // `pnpm dev` serves localhost without either (access.ts); everything else must set them.
  const dev = !!import.meta.dev
  const required = (name: string) => new ConfigInvalid({ message: `${name} is required; see .env.example` })
  if (!dev && !get(owner, '')) return yield* required('PIANO_OWNER')
  const hostList = get(hosts, '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  if (!dev && hostList.length === 0) return yield* required('PIANO_HOSTS')

  return {
    dataDir: expandPath(get(dataDir, '~/.piano')),
    piBin: expandPath(get(piBin, '~/.pi/agent/bin/pi')),
    owner: get(owner, ''),
    hosts: hostList,
    chatsCwd: expandPath(get(chatsCwd, '~/.piano/chats')),
  }
})

/** Test helper: load config from a plain record instead of process.env. */
export const loadConfigFrom = (env: Record<string, string | undefined>) =>
  loadConfig.pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env)))
