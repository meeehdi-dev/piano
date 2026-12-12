import { Effect } from 'effect'
import { isUiFeature } from '../../shared/utils/features'
import { BadRequest } from '../services/Errors'
import { Usage } from '../services/Usage'

// The client sends via navigator.sendBeacon: a JSON string body (or {feature}) with content-type text/plain.
export default defineEventHandler(async (event) => {
  let feature: unknown
  try {
    const parsed = JSON.parse((await readRawBody(event)) ?? '')
    feature = typeof parsed === 'string' ? parsed : parsed?.feature
  } catch {
    /* falls through to 400 */
  }
  await run(
    Effect.gen(function* () {
      if (!isUiFeature(feature)) return yield* new BadRequest({ message: 'unknown feature' })
      yield* (yield* Usage).bump(feature)
    }),
    event,
  )
  setResponseStatus(event, 204)
  return null
})
