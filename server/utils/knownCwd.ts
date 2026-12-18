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

/** Trust boundary: `cwd` must be a registered project path (git or not) or a non-missing worktree. */
export const knownFolder = (cwd: unknown) =>
  Effect.gen(function* () {
    const projects = yield* Projects.use((p) => p.list())
    const wts = yield* Projects.use((p) => p.cwds())
    if (
      typeof cwd !== 'string' ||
      !(projects.some((p) => p.path === cwd) || wts.some((c) => !c.missing && c.cwd === cwd))
    )
      return yield* new BadRequest({ message: 'Unknown project or worktree' })
    return cwd
  })
