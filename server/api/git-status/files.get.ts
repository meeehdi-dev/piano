import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { diffFiles } from '../../utils/git'
import { knownRepoCwd } from '../../utils/knownCwd'

/** Per-file changes for one known repo/worktree cwd (display only). */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const cwd = yield* knownRepoCwd(getQuery(event).cwd)
      return (yield* diffFiles(cwd)) ?? (yield* new BadRequest({ message: 'git diff failed' }))
    }),
    event,
  )
})
