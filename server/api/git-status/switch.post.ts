import { Chats } from '../../services/Chats'

/** Switches the branch of a project's main checkout (`{ cwd, branch }`) → `{ ok: true }`; 409 while a chat in it is in use. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ cwd?: unknown; branch?: unknown }>(event)
  return await run(
    Chats.use((c) => c.switchBranch(body?.cwd, body?.branch)),
    event,
  )
})
