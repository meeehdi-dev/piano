import { Effect } from 'effect'
import { Projects } from '../../services/Projects'
import { fetchAll } from '../../utils/git'

/** Fetches every known repo/worktree once (page load; non-interactive). Worktrees share a repo's refs: one fetch per repo. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const all = (yield* Projects.use((p) => p.cwds())).filter((c) => !c.missing)
      yield* fetchAll([...new Set(all.map((c) => c.project))])
      return { ok: true }
    }),
    event,
  )
})
