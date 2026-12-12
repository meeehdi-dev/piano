import { Effect } from 'effect'
import { AppConfig } from '../services/Config'

/** GET /api/status → `{ chatsCwd }`. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const { chatsCwd } = yield* AppConfig
      return { chatsCwd }
    }),
    event,
  )
})
