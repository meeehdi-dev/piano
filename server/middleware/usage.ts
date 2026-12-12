import { matchRoute } from '../../shared/utils/features'
import { Usage } from '../services/Usage'

// Runs after access.ts (alphabetical). Fire and forget: counting never fails or delays a request.
export default defineEventHandler((event) => {
  const feature = matchRoute(event.method, event.path)
  if (!feature) return
  // Only successful requests count (4xx/5xx are not use).
  event.node.res.once('finish', () => {
    if (event.node.res.statusCode >= 400) return
    void run(
      Usage.use((u) => u.bump(feature)),
      event,
    ).catch((e) => console.error('[piano] usage', e))
  })
})
