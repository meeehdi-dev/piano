import { Agents } from '../../services/Agents'

/** Body `{ ids }`: the new order of the stored agents. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ ids?: unknown }>(event)
  await run(
    Agents.use((a) => a.reorder(body?.ids)),
    event,
  )
  setResponseStatus(event, 204)
  return null
})
