import { Chats } from '../../services/Chats'

/** → ChatSummary[] (updatedAt desc) */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return run(Chats.list(user.id), event)
})
