import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { recentCommits } from '../../utils/git'
import { knownRepo } from '../../utils/knownCwd'

/** Up to 10 unpushed commits (worktree: ahead of the main checkout; `?behind=1`: behind upstream) for one known repo/worktree cwd (display only). */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const q = getQuery(event)
      const c = yield* knownRepo(q.cwd)
      const range = q.behind === '1' ? 'behind' : c.cwd !== c.project ? 'worktree' : 'ahead'
      return (yield* recentCommits(c.cwd, range)) ?? (yield* new BadRequest({ message: 'git log failed' }))
    }),
    event,
  )
})
