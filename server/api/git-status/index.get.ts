import { Effect } from 'effect'
import type { GitStat } from '#shared/types/project'
import { Projects } from '../../services/Projects'
import { diffStat, isMerged } from '../../utils/git'

/** `Record<cwd, GitStat>` for repos and worktrees (display only); cwds without a result are omitted. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(Effect.gen(function*() {
    const all = (yield* Projects.use((p) => p.cwds())).filter((c) => c.repo && !c.missing)
    const heads = new Map(all.filter((c) => c.cwd === c.repo).map((c) => [c.repo, c.head]))
    const stats = yield* Effect.forEach(all, (c) => Effect.all([
      diffStat(c.cwd),
      c.branch && c.cwd !== c.repo ? isMerged(c.cwd, c.branch, heads.get(c.repo)) : Effect.succeed(false),
    ]), { concurrency: 4 })
    const out: Record<string, GitStat> = {}
    all.forEach((c, i) => { const [s, merged] = stats[i]!; if (s) out[c.cwd] = { ...s, branch: c.head ?? c.branch, ...(merged && { merged }) } })
    return out
  }), event)
})
