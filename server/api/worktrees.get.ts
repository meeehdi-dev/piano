import { Effect } from 'effect'
import type { Worktree } from '#shared/types/project'
import { Projects } from '../services/Projects'

/** Worktrees of every git project (sidebar; `git worktree list` is cached 10 s per repo). */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Projects.use((p) => p.cwds()).pipe(
      Effect.map((l) =>
        l.flatMap((c): Worktree[] =>
          c.branch
            ? [
                {
                  cwd: c.cwd,
                  project: c.project,
                  branch: c.branch,
                  ...(c.sha && { sha: c.sha }),
                  ...(c.missing && { missing: true as const }),
                },
              ]
            : [],
        ),
      ),
    ),
    event,
  )
})
