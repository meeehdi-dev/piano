import { Effect } from 'effect'
import { ClaudeLogin } from '../../../services/ClaudeLogin'
import { ClaudeProvider } from '../../../services/ClaudeProvider'
import { loginHttpError } from '../../../utils/claude'

/** → { url }. Errors: 401 sign-in, 503 `claude_unavailable`, 409 `busy`, 422 `unsupported`, 500 `spawn_failed`, 504 `timeout`. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return run(Effect.gen(function*() {
    if (!(yield* ClaudeProvider).available) {
      return yield* Effect.sync(() => { throw loginHttpError('claude_unavailable') })
    }
    return yield* (yield* ClaudeLogin).start()
  }).pipe(Effect.catchTag('ClaudeLoginError', (e) => Effect.sync(() => { throw loginHttpError(e.reason) }))), event)
})
