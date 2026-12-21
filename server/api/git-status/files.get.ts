import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { commitFiles, diffFiles, isSha } from '../../utils/git'
import { knownRepoCwd } from '../../utils/knownCwd'

/** Per-file changes for one known repo/worktree cwd (display only); optional `sha` = that commit's files. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const q = getQuery(event)
      const cwd = yield* knownRepoCwd(q.cwd)
      if (q.sha === undefined) return (yield* diffFiles(cwd)) ?? (yield* new BadRequest({ message: 'git diff failed' }))
      if (!isSha(q.sha)) return yield* new BadRequest({ message: 'Invalid commit' })
      return (yield* commitFiles(cwd, q.sha)) ?? (yield* new BadRequest({ message: 'git show failed' }))
    }),
    event,
  )
})
