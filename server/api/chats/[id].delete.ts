import { Chats } from '../../services/Chats'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Chats.use((c) => c.remove(id, { external: true })),
    event,
  )
})
