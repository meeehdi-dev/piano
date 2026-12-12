import { Chats } from '../../services/Chats'

/** Body `{ ids }`: the new order of (some of) the active chats. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ ids?: unknown }>(event)
  await run(
    Chats.use((c) => c.reorder(body?.ids)),
    event,
  )
  setResponseStatus(event, 204)
  return null
})
