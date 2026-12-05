import { Context, Effect, Layer } from 'effect'
import type { MutableModels } from '@earendil-works/pi-ai'

/** Env var the Claude CLI reads for the subscription token. ANTHROPIC_API_KEY must never reach it. */
export const CLAUDE_TOKEN_ENV = 'CLAUDE_CODE_OAUTH_TOKEN'

export interface ClaudeProviderShape {
  /** False until S4 ships the real implementation: validate/listModels then report claude_code as unavailable. */
  readonly available: boolean
  /**
   * S4 replaces this file only. Register the pi-claude-code provider on `models`.
   * `auth.token()` is read at request time (the token can change); put it in the spawned CLI's env as
   * CLAUDE_CODE_OAUTH_TOKEN and strip ANTHROPIC_API_KEY.
   */
  readonly register: (models: MutableModels, auth: { readonly token: () => Promise<string | undefined> }) => Effect.Effect<void>
}

export class ClaudeProvider extends Context.Service<ClaudeProvider, ClaudeProviderShape>()('piano/services/ClaudeProvider') {
  /** Default: unavailable no-op (S4 replaces). */
  static readonly layer = Layer.succeed(ClaudeProvider, ClaudeProvider.of({ available: false, register: () => Effect.void }))
}

/** Env for the Claude CLI child: no API-key billing, only the subscription token. */
export const claudeEnv = (token: string, base: Record<string, string | undefined> = process.env): Record<string, string | undefined> => ({
  ...base,
  ANTHROPIC_API_KEY: undefined,
  [CLAUDE_TOKEN_ENV]: token,
})
