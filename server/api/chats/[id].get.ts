import { Chats } from '../../services/Chats'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Chats.use((c) => c.get(id)),
    event,
  )
})
