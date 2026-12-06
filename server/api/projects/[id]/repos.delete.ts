import { Projects } from '../../../services/Projects'

/** `?path=<repo>` → the updated project. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const path = getQuery(event).path
  return await run(Projects.use((p) => p.removeRepo(id, path)), event)
})
