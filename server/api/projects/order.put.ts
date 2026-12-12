import { Projects } from '../../services/Projects'

/** Body `{ paths }`: every project path once, in the new order. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ paths?: unknown }>(event)
  return await run(
    Projects.use((p) => p.reorder(body?.paths)),
    event,
  )
})
