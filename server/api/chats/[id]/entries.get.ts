import { Chats } from '../../../services/Chats'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const id = getRouterParam(event, 'id') ?? ''
  const before = getQuery(event).before
  return await run(
    Chats.use((c) => c.entries(id, before)),
    event,
  )
})
