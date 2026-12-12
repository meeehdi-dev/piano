import { Effect } from 'effect'
import { Db } from '../services/Db'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  await run(
    Effect.gen(function* () {
      const db = yield* Db
      return yield* db.get('SELECT 1 AS ok')
    }),
    event,
  )
  return { ok: true }
})
