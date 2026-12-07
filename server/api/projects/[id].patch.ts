import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ name?: unknown; icon?: unknown }>(event)
  return await run(Projects.use((p) => p.update(id, { name: body?.name, icon: body?.icon })), event)
})
