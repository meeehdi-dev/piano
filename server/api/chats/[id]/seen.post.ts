import { Chats } from '../../../services/Chats'

/** → { ok } */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await run(Chats.seen(user.id, getRouterParam(event, 'id') ?? ''), event)
  return { ok: true }
})
