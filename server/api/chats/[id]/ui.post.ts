import { Chats } from '../../../services/Chats'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody(event)
  return await run(
    Chats.use((c) => c.answerUi(id, body)),
    event,
  )
})
