import { Effect } from 'effect'
import { Terminals } from '../services/Terminals'

/** Folders that have a shell (`string[]`); never starts one. */
export default defineEventHandler(async (event) => {
  return await run(
    Terminals.use((t) => Effect.sync(t.folders)),
    event,
  )
})
