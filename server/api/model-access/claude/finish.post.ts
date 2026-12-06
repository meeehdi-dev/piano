import { Effect, Redacted } from 'effect'
import { Agent } from '../../../services/Agent'
import { ClaudeLogin } from '../../../services/ClaudeLogin'
import { ModelAccess } from '../../../services/ModelAccess'
import { loginHttpError } from '../../../utils/claude'
import { CLAUDE_TEST_MODEL } from '../../../utils/modelAccessInput'

/**
 * { code } → { ok: true }. Errors (`data.code`): 400 bad body, 401 sign-in, 409 `no_pending`, 422 `code_rejected`|`no_plan`|`unauthorized`,
 * 504 `timeout`, 502 `exited`|`failed`|`model_not_found`, 503 `unavailable`. The token is saved only after the test turn succeeds.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBody<{ code?: unknown }>(event).catch(() => undefined)
  if (typeof body?.code !== 'string' || !body.code.trim() || body.code.length > 1100) {
    throw createError({ statusCode: 400, message: 'Paste the code shown on the Claude page' })
  }
  const code = body.code
  return run(Effect.gen(function*() {
    const token = yield* (yield* ClaudeLogin).finish(code)
    yield* (yield* Agent).validate({ kind: 'claude_code', provider: 'claude-code', secret: Redacted.value(token), modelId: CLAUDE_TEST_MODEL })
    const access = yield* ModelAccess
    const prev = yield* access.get()
    yield* access.set({
      userId: user.id, kind: 'claude_code', provider: 'claude-code', secret: Redacted.value(token),
      modelId: prev?.kind === 'claude_code' ? prev.modelId : null,
      thinkingLevel: prev?.kind === 'claude_code' ? prev.thinkingLevel : null,
    })
    return { ok: true }
  }).pipe(
    Effect.catchTags({
      ClaudeLoginError: (e) => Effect.sync(() => { throw loginHttpError(e.reason) }),
      ValidationError: (e) => Effect.sync(() => { throw loginHttpError(e.reason) }),
    }),
  ), event)
})
