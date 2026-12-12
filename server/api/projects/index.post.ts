import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ path?: unknown; name?: unknown; icon?: unknown }>(event)
  return await run(
    Projects.use((p) => p.create(body ?? {})),
    event,
  )
})
