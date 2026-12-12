import { Chats } from '../../services/Chats'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  return await run(
    Chats.use((c) => c.create(body)),
    event,
  )
})
