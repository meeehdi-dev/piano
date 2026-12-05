import { Chats } from '../../services/Chats'

/** Removes the chat row; the durable conversation is left in durable.sqlite. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await run(Chats.remove(user.id, getRouterParam(event, 'id') ?? ''), event)
  return { ok: true }
})
