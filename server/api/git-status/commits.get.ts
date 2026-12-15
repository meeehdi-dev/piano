import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { recentCommits } from '../../utils/git'
import { knownRepo } from '../../utils/knownCwd'

/** Up to 10 unpushed commits (worktree: ahead of the main checkout) for one known repo/worktree cwd (display only). */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const c = yield* knownRepo(getQuery(event).cwd)
      return (
        (yield* recentCommits(c.cwd, c.cwd !== c.project)) ?? (yield* new BadRequest({ message: 'git log failed' }))
      )
    }),
    event,
  )
})
