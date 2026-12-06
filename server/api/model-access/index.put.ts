import { Effect } from 'effect'
import { Agent } from '../../services/Agent'
import { ModelAccess } from '../../services/ModelAccess'
import { loginHttpError } from '../../utils/claude'
import { CLAUDE_TEST_MODEL, parsePut, TEST_MODELS } from '../../utils/modelAccessInput'

const fail = (statusCode: number, message: string, code?: string) =>
  Effect.sync(() => { throw createError({ statusCode, message, data: code ? { code } : undefined }) })

/**
 * Body: {kind:'api_key', provider, key} | {kind:'claude_code', token} | {modelId, thinkingLevel?}.
 * Credentials are validated with one tiny completion before saving. → { ok: true }.
 * Errors: 400 bad body / unknown model, 401, 422 `unauthorized`, 502 `failed`|`model_not_found`, 503 `unavailable`.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const parsed = parsePut(await readBody(event).catch(() => undefined))
  if (!parsed.ok) throw createError({ statusCode: 400, message: parsed.message })
  const input = parsed.value

  return run(Effect.gen(function*() {
    const access = yield* ModelAccess
    const agent = yield* Agent
    const prev = yield* access.get()

    if (input.type === 'model') {
      if (!prev) return yield* fail(409, 'Connect a model first')
      const m = (yield* agent.listModels()).find((x) => x.modelId === input.modelId)
      if (!m) return yield* fail(400, 'That model is not available')
      if (input.thinkingLevel && !m.thinkingLevels.includes(input.thinkingLevel as never)) {
        return yield* fail(400, 'This model does not support that thinking level')
      }
      yield* access.set({ userId: user.id, kind: prev.kind, provider: prev.provider, modelId: m.modelId, thinkingLevel: input.thinkingLevel })
      return { ok: true }
    }

    const api = input.type === 'api_key'
    const provider = api ? input.provider : 'claude-code'
    const secret = api ? input.key : input.token
    yield* agent.validate({ kind: input.type, provider, secret, modelId: api ? TEST_MODELS[provider]! : CLAUDE_TEST_MODEL })
    // The default model survives a reconnect to the same provider; otherwise the user picks again.
    const same = prev?.kind === input.type && prev.provider === provider
    yield* access.set({
      userId: user.id, kind: input.type, provider, secret, plan: null,
      modelId: same ? prev.modelId : null, thinkingLevel: same ? prev.thinkingLevel : null,
    })
    return { ok: true }
  }).pipe(
    Effect.catchTags({
      ValidationError: (e) => Effect.sync(() => { throw loginHttpError(e.reason) }),
      ModelAccessInvalid: (e) => fail(400, e.message),
      AgentError: () => fail(502, 'Could not load the model list. Try again'),
    }),
  ), event)
})
