import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { commitFiles, diffFiles, fileDiff, isSha } from '../../utils/git'
import { knownRepoCwd } from '../../utils/knownCwd'

/** Unified diff of one changed file (display only); `path` must be one of the cwd's changed files. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const q = getQuery(event)
      const cwd = yield* knownRepoCwd(q.cwd)
      if (q.sha !== undefined && !isSha(q.sha)) return yield* new BadRequest({ message: 'Invalid commit' })
      const sha = q.sha
      const f = (yield* sha ? commitFiles(cwd, sha) : diffFiles(cwd))?.find((x) => x.path === q.path)
      if (!f) return yield* new BadRequest({ message: 'Not a changed file' })
      return { diff: (yield* fileDiff(cwd, f, sha)) ?? (yield* new BadRequest({ message: 'git diff failed' })) }
    }),
    event,
  )
})
