import { Effect } from 'effect'
import { BadRequest } from '../services/Errors'
import { Projects } from '../services/Projects'

/** Trust boundary: `cwd` must be a known, non-missing repo/worktree cwd. */
export const knownRepoCwd = (cwd: unknown) =>
  Effect.gen(function*() {
    const known = (yield* Projects.use((p) => p.cwds())).some((c) => c.repo && !c.missing && c.cwd === cwd)
    if (typeof cwd !== 'string' || !known) return yield* new BadRequest({ message: 'Unknown repo or worktree' })
    return cwd
  })
