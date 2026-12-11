import { Projects } from '../../../../services/Projects'

/** Body `{ paths }`: the new order of the project's repos. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ paths?: unknown }>(event)
  await run(Projects.use((p) => p.reorderRepos(id, body?.paths)), event)
  setResponseStatus(event, 204)
  return null
})
