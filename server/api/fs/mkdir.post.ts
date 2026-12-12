import { makeDir } from '../../utils/dirs'

/** Body `{ parent, name }` → `{ path }`: new subfolder (mode 0755) under $HOME. Same-origin check = access middleware (non-GET). */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ parent?: unknown; name?: unknown }>(event)
  return await run(makeDir(body?.parent, body?.name), event)
})
