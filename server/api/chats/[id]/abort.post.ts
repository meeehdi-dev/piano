import { Chats } from '../../../services/Chats'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await run(Chats.abort(user.id, getRouterParam(event, 'id') ?? ''), event)
  return { ok: true }
})
