import { Chats } from '../../../services/Chats'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  await run(
    Chats.use((c) => c.activate(id)),
    event,
  )
  setResponseStatus(event, 204)
  return null
})
