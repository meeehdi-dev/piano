import { Chats } from '../../services/Chats'

/** { text? } → { id } */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBody<{ text?: unknown }>(event).catch(() => undefined)
  const text = body?.text
  if (text !== undefined && typeof text !== 'string') throw createError({ statusCode: 400, message: 'text must be a string' })
  return run(Chats.create(user.id, text?.trim() ? text : undefined), event)
})
