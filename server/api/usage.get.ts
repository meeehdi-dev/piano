import { Effect } from 'effect'
import { Usage } from '../services/Usage'

/** GET /api/usage → `ClaudeLimits`. */
export default defineEventHandler((event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return run(
    Effect.flatMap(Usage, (u) => Effect.promise(u.get)),
    event,
  )
})
