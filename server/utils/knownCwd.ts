import { Effect } from 'effect'
import { BadRequest } from '../services/Errors'
import { Projects } from '../services/Projects'

/** Trust boundary: `cwd` must be a known, non-missing git project or worktree cwd (non-git projects never match). */
export const knownRepo = (cwd: unknown) =>
  Effect.gen(function* () {
    const known = (yield* Projects.use((p) => p.cwds())).find((c) => !c.missing && c.cwd === cwd)
    if (typeof cwd !== 'string' || !known) return yield* new BadRequest({ message: 'Unknown repo or worktree' })
    return known
  })

export const knownRepoCwd = (cwd: unknown) => knownRepo(cwd).pipe(Effect.map((c) => c.cwd))
