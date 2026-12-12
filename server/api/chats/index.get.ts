import { Chats } from '../../services/Chats'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const project = getQuery(event).project
  return await run(
    Chats.use((c) => c.list(typeof project === 'string' && project ? project : undefined)),
    event,
  )
})
