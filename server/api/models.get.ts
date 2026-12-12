import { Chats } from '../services/Chats'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Chats.use((c) => c.models()),
    event,
  )
})
