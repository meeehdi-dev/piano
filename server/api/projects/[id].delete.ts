import { Effect } from 'effect'
import { Projects } from '../../services/Projects'
import { Terminals } from '../../services/Terminals'

// [id] = encodeURIComponent(project path). Removes piano's row only; the folder is left alone.
export default defineEventHandler(async (event) => {
  const path = getRouterParam(event, 'id', { decode: true }) ?? ''
  return await run(
    Effect.gen(function* () {
      const projects = yield* Projects
      const terminals = yield* Terminals
      // Read first: the delete forgets the worktrees.
      const known = yield* projects.cwds().pipe(Effect.orElseSucceed(() => []))
      const removed = yield* projects.remove(path)
      for (const cwd of [path, ...known.filter((k) => k.project === path).map((k) => k.cwd)]) {
        // A project that stays can still have the folder; a failed lookup keeps the shell.
        const kept = yield* projects.byCwd(cwd).pipe(Effect.orElseSucceed(() => true))
        if (!kept) terminals.kill(cwd)
      }
      return removed
    }),
    event,
  )
})
