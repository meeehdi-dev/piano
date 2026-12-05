import { Effect } from 'effect'
import { Db } from '../../services/Db'
import { GRANT_COOKIE } from '../../services/SetupGate'
import { FRESH_AGE } from '../../utils/auth'

interface Row { kind: 'api_key' | 'claude_code'; provider: string | null; model_id: string | null; thinking_level: string | null; updated_at: number }

/** Never returns secrets: only the columns below, never `secret_enc`. */
export default defineEventHandler(async (event) => {
  const { gate, ownerExists, db } = await getAuthKit()
  const session = await getOwnerSession(event)
  const row = await run(Effect.gen(function*() {
    return yield* (yield* Db).get<Row>('SELECT kind, provider, model_id, thinking_level, updated_at FROM model_access LIMIT 1')
  }), event)
  const passkeys = (db.raw.prepare('SELECT COUNT(*) AS n FROM passkey').get() as { n: number }).n
  return {
    ownerExists: ownerExists(),
    setupMode: gate.setupMode(),
    unlocked: gate.check(getCookie(event, GRANT_COOKIE)),
    signedIn: !!session,
    freshSession: !!session && Date.now() - new Date(session.session.createdAt).getTime() < FRESH_AGE * 1000,
    passkeys,
    modelAccess: row
      ? { kind: row.kind, provider: row.provider, ...(row.kind === 'claude_code' ? { tokenCreatedAt: row.updated_at } : {}) }
      : null,
    defaultModel: row?.model_id ? { provider: row.provider, modelId: row.model_id, thinkingLevel: row.thinking_level } : null,
  }
})
