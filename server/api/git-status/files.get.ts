import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { Projects } from '../../services/Projects'
import { diffFiles } from '../../utils/git'

/** Per-file changes for one known repo/worktree cwd (display only). */
export default defineEventHandler(async (event) => {
  const cwd = getQuery(event).cwd
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(Effect.gen(function*() {
    const known = (yield* Projects.use((p) => p.cwds())).some((c) => c.repo && !c.missing && c.cwd === cwd)
    if (typeof cwd !== 'string' || !known) return yield* new BadRequest({ message: 'Unknown repo or worktree' })
    return (yield* diffFiles(cwd)) ?? (yield* new BadRequest({ message: 'git diff failed' }))
  }), event)
})
