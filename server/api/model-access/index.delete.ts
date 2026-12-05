import { Effect } from 'effect'
import { ModelAccess } from '../../services/ModelAccess'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  await run(Effect.gen(function*() { yield* (yield* ModelAccess).clear() }), event)
  return { ok: true }
})
