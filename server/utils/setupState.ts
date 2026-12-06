import type { ModelAccessInfo } from '../services/ModelAccess'

/** Public part of /api/setup/state. Picks fields, so a secret can never leak through a spread. */
export const buildSetupState = (
  s: { ownerExists: boolean; setupMode: boolean; unlocked: boolean; signedIn: boolean; freshSession: boolean },
  signedInData?: { passkeys: number; access?: ModelAccessInfo },
) => {
  const { access, passkeys } = s.signedIn && signedInData ? signedInData : { access: undefined, passkeys: 0 }
  return {
    ownerExists: s.ownerExists,
    setupMode: s.setupMode,
    unlocked: s.unlocked,
    signedIn: s.signedIn,
    freshSession: s.freshSession,
    passkeys,
    modelAccess: access ? { kind: access.kind, provider: access.provider, ...(access.kind === 'claude_code' ? (access.hasSecret ? { tokenCreatedAt: access.updatedAt } : { plan: access.plan }) : {}) } : null,
    defaultModel: access?.modelId ? { provider: access.provider, modelId: access.modelId, thinkingLevel: access.thinkingLevel } : null,
  }
}
