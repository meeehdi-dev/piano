import { Projects } from '../../services/Projects'

/** Body `{ ids }`: the new order of the projects. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ ids?: unknown }>(event)
  await run(Projects.use((p) => p.reorder(body?.ids)), event)
  setResponseStatus(event, 204)
  return null
})
