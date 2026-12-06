import { Effect } from 'effect'
import { ModelAccess } from '../../services/ModelAccess'
import { GRANT_COOKIE } from '../../services/SetupGate'
import { FRESH_AGE } from '../../utils/auth'
import { buildSetupState } from '../../utils/setupState'

/** Public. Model access and passkey count only with a session; never secrets (see buildSetupState). */
export default defineEventHandler(async (event) => {
  const { gate, ownerExists, db } = await getAuthKit()
  const session = await getOwnerSession(event)
  const base = {
    ownerExists: ownerExists(),
    setupMode: gate.setupMode(),
    unlocked: gate.check(getCookie(event, GRANT_COOKIE)),
    signedIn: !!session,
    freshSession: !!session && Date.now() - new Date(session.session.createdAt).getTime() < FRESH_AGE * 1000,
  }
  if (!session) return buildSetupState(base)
  const access = await run(Effect.gen(function*() { return yield* (yield* ModelAccess).get() }), event)
  const passkeys = (db.raw.prepare('SELECT COUNT(*) AS n FROM passkey').get() as { n: number }).n
  return buildSetupState(base, { passkeys, access })
})
