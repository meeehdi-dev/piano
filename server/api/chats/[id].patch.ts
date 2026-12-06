import { Chats } from '../../services/Chats'
import { parseChatModel } from '../../utils/entries'

/** { provider, modelId, thinkingLevel? } → ChatModel. Applies from the next request. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const model = parseChatModel(await readBody(event).catch(() => undefined))
  if (typeof model === 'string') throw createError({ statusCode: 400, message: model })
  return run(Chats.setModel(user.id, getRouterParam(event, 'id') ?? '', model), event)
})
