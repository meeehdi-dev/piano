import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ name?: unknown }>(event)
  return await run(Projects.use((p) => p.rename(id, body?.name)), event)
})
