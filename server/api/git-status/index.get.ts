import { Effect } from 'effect'
import type { GitStat } from '#shared/types/project'
import { Projects } from '../../services/Projects'
import { diffStat } from '../../utils/git'

/** `Record<cwd, GitStat>` for repos and worktrees (display only); cwds without a result are omitted. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(Effect.gen(function*() {
    const all = (yield* Projects.use((p) => p.cwds())).filter((c) => c.repo && !c.missing)
    const stats = yield* Effect.forEach(all, (c) => diffStat(c.cwd), { concurrency: 4 })
    const out: Record<string, GitStat> = {}
    all.forEach((c, i) => { const s = stats[i]; if (s) out[c.cwd] = { ...s, branch: c.head ?? c.branch } })
    return out
  }), event)
})
