import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: unknown }>(event)
  return await run(Projects.use((p) => p.create(body?.name)), event)
})
