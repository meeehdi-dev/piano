import { passkeyClient } from '@better-auth/passkey/client'
import { createAuthClient } from 'better-auth/vue'

export const authClient = createAuthClient({ plugins: [passkeyClient()] })

export interface SetupState {
  ownerExists: boolean
  setupMode: boolean
  unlocked: boolean
  signedIn: boolean
  freshSession: boolean
  passkeys: number
  modelAccess: { kind: 'api_key' | 'claude_code'; provider: string | null; tokenCreatedAt?: number; plan?: string | null } | null
  defaultModel: { provider: string | null; modelId: string; thinkingLevel: string | null } | null
}

export const fetchSetupState = () => $fetch<SetupState>('/api/setup/state', { headers: useRequestHeaders(['cookie']) })
