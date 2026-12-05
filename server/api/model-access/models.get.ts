import { Effect } from 'effect'
import { Agent } from '../../services/Agent'

/** → models available for the saved access (empty when not connected). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return run(Effect.gen(function*() { return yield* (yield* Agent).listModels() }).pipe(
    Effect.catchTag('AgentError', () => Effect.sync(() => { throw createError({ statusCode: 502, message: 'Could not load the model list. Try again' }) })),
  ), event)
})
