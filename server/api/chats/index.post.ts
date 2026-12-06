import { Chats } from '../../services/Chats'
import { parseChatModel } from '../../utils/entries'

/** { text?, model?: ChatModel } → { id } */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBody<{ text?: unknown; model?: unknown }>(event).catch(() => undefined)
  const text = body?.text
  if (text !== undefined && typeof text !== 'string') throw createError({ statusCode: 400, message: 'text must be a string' })
  const model = body?.model === undefined ? undefined : parseChatModel(body.model)
  if (typeof model === 'string') throw createError({ statusCode: 400, message: model })
  return run(Chats.create(user.id, text?.trim() ? text : undefined, model), event)
})
