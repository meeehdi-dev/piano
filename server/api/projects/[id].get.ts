import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const id = getRouterParam(event, 'id') ?? ''
  return await run(Projects.use((p) => p.get(id)), event)
})
