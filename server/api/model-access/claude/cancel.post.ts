import { Effect } from 'effect'
import { ClaudeLogin } from '../../../services/ClaudeLogin'

/** → { ok: true } (also when nothing is pending). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  await run(Effect.gen(function*() { yield* (yield* ClaudeLogin).cancel() }), event)
  return { ok: true }
})
