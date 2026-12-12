import { Chats } from '../../../services/Chats'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Chats.use((c) => c.abort(id)),
    event,
  )
})
