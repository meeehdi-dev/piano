import { Projects } from '../../services/Projects'

// Removes piano rows only; herdr workspaces/worktrees are left alone.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(Projects.use((p) => p.remove(id)), event)
})
