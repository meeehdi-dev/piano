import { createClaudeCodeProvider } from '@piano/pi-claude-code'
import type { MutableModels, Provider } from '@earendil-works/pi-ai'
import { Context, Effect, Layer } from 'effect'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { AppConfig } from './Config'

/** Env var the Claude CLI reads for the subscription token. ANTHROPIC_API_KEY must never reach it. */
export const CLAUDE_TOKEN_ENV = 'CLAUDE_CODE_OAUTH_TOKEN'

export interface ClaudeProviderShape {
  /** True when the `claude` binary is on PATH (checked once at layer build). */
  readonly available: boolean
  /** Registers pi-claude-code on `models`. `auth.token()` is read per request, so a changed token applies at once. */
  readonly register: (models: MutableModels, auth: { readonly token: () => Promise<string | undefined> }) => Effect.Effect<void>
}

/** Env for the Claude CLI child: subscription token only, never API-key billing. */
export const claudeEnv = (token: string, base: Record<string, string | undefined> = process.env, configDir?: string): Record<string, string> => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) if (v !== undefined && k !== 'ANTHROPIC_API_KEY') env[k] = v
  env[CLAUDE_TOKEN_ENV] = token
  env.DISABLE_AUTOUPDATER = '1'
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir
  return env
}

export const onPath = (cmd: string, path = process.env.PATH ?? ''): boolean =>
  path.split(delimiter).some((dir) => {
    try { accessSync(join(dir, cmd), constants.X_OK); return true } catch { return false }
  })

/**
 * Wraps the vendored provider so the token reaches the CLI per request: pi-ai merges `resolve().env` into the
 * request env, which pi-claude-code layers over process.env (and strips ANTHROPIC_API_KEY from).
 * Static model list only: no refreshModels, so no discovery call with a half-configured env.
 */
export const wrapClaudeProvider = (
  base: Provider,
  token: () => Promise<string | undefined>,
  configDir?: string,
): Provider => {
  const apiKey = base.auth.apiKey!
  return {
    ...base,
    refreshModels: undefined,
    auth: {
      ...base.auth,
      apiKey: {
        ...apiKey,
        // `claude auth status` only checks token presence, so skip spawning it.
        check: async () => ((await token()) ? { type: 'api_key', source: 'Claude subscription token' } : undefined),
        resolve: async ({ signal }) => {
          signal.throwIfAborted()
          const t = await token()
          if (!t) return undefined
          // Phase 2 risk (PLAN risk 6): the vendored request path still spreads the full process.env into the CLI child.
          // base {}: process.env is merged (and ANTHROPIC_API_KEY stripped) by the vendored request path.
          return { auth: { apiKey: 'external-process' }, env: claudeEnv(t, {}, configDir), source: 'Claude subscription token' }
        },
      },
    },
  }
}

export class ClaudeProvider extends Context.Service<ClaudeProvider, ClaudeProviderShape>()('piano/services/ClaudeProvider') {
  static readonly layer = Layer.effect(
    ClaudeProvider,
    Effect.gen(function*() {
      const { dataDir } = yield* AppConfig
      const available = onPath('claude')
      // Keeps the CLI's own state out of $HOME.
      const configDir = join(dataDir, 'claude')
      if (available) mkdirSync(configDir, { recursive: true, mode: 0o700 })
      return ClaudeProvider.of({
        available,
        register: (models, auth) =>
          Effect.sync(() => {
            if (available) models.setProvider(wrapClaudeProvider(createClaudeCodeProvider(), auth.token, configDir))
          }),
      })
    }),
  )
}
