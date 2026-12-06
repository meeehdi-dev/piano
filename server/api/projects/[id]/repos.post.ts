import { Projects } from '../../../services/Projects'

/** Body `{ path }` → `{ project, herdr: 'online'|'offline' }`. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ path?: unknown }>(event)
  return await run(Projects.use((p) => p.addRepo(id, body?.path)), event)
})
