import { Chats } from '../../services/Chats'

/** Body `{ provider, modelId, thinkingLevel? }`. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody(event)
  return await run(Chats.use((c) => c.patch(id, body)), event)
})
