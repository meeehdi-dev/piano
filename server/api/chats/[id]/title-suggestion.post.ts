import { Chats } from '../../../services/Chats'

/** → `{ title?, icon? }`; writes nothing. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Chats.use((c) => c.suggest(id)),
    event,
  )
})
