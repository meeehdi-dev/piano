import { Effect } from 'effect'
import { ModelAccess } from '../../services/ModelAccess'
import { publicAccess } from '../../utils/modelAccessInput'

/** → metadata or null. Never the secret. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const a = await run(Effect.gen(function*() { return yield* (yield* ModelAccess).get() }), event)
  return a ? publicAccess(a) : null
})
