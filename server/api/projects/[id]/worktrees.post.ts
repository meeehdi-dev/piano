import { Projects } from '../../../services/Projects'

/** Body `{ repo, branch, base }` → the created `Worktree` (via herdr). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ repo?: unknown; branch?: unknown; base?: unknown }>(event)
  return await run(Projects.use((p) => p.createWorktree(id, body?.repo, body?.branch, body?.base)), event)
})
