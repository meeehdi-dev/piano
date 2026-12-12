import { Effect } from 'effect'
import { AppConfig } from '../services/Config'
import { Chats } from '../services/Chats'

/** `PianoStatus` (shared type). */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const { chatsCwd } = yield* AppConfig
      const limits = yield* (yield* Chats).limits().pipe(Effect.orElseSucceed(() => undefined))
      return { chatsCwd, ...(limits ? { limits } : {}) }
    }),
    event,
  )
})
