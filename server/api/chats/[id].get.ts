import { Chats } from '../../services/Chats'

/** → ChatDetail */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return run(Chats.get(user.id, getRouterParam(event, 'id') ?? ''), event)
})
