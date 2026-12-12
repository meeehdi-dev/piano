import { Effect } from 'effect'
import { PiConfig } from '../../services/PiConfig'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    PiConfig.use((c) => Effect.sync(() => c.instructions.get())),
    event,
  )
})
