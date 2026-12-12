import { Chats } from '../../../services/Chats'

/** Body `{ cwd }` → `{ id }` (the forked chat's new id). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody(event)
  return await run(
    Chats.use((c) => c.moveTo(id, body)),
    event,
  )
})
