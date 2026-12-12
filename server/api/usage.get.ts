import { Effect } from 'effect'
import { ROUTE_FEATURES, UI_FEATURES } from '../../shared/utils/features'
import { Usage } from '../services/Usage'
import { defaultSessionsRoot } from '../utils/sessionFile'
import { scanAll } from '../utils/toolUsage'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const counts = await run(
    Effect.gen(function* () {
      return yield* (yield* Usage).counts()
    }),
    event,
  )
  const join = <T extends { id: string }>(rows: readonly T[]) =>
    rows.map((r) => ({
      ...r,
      ...(counts[r.id] ?? { d7: 0, d30: 0, all: 0, lastDay: null, lastAt: null }),
      never: !counts[r.id]?.all,
    }))
  const tools = await scanAll(defaultSessionsRoot(), Date.now())
  return { routes: join(ROUTE_FEATURES), ui: join(UI_FEATURES), tools }
})
