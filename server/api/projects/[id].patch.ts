import { Projects } from '../../services/Projects'

// [id] = encodeURIComponent(project path)
export default defineEventHandler(async (event) => {
  const path = getRouterParam(event, 'id', { decode: true }) ?? ''
  const body = await readBody<{ name?: unknown; icon?: unknown }>(event)
  return await run(
    Projects.use((p) => p.update(path, { name: body?.name, icon: body?.icon })),
    event,
  )
})
