import { Chats } from '../../../services/Chats'

/** { text, requestId (uuid) } → { ok }. Same requestId = same submission (safe to retry). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBody<{ text?: unknown; requestId?: unknown }>(event).catch(() => undefined)
  // Types are re-checked by validateMessage; this only narrows for the compiler.
  await run(Chats.send(user.id, getRouterParam(event, 'id') ?? '', body?.text as string, body?.requestId as string), event)
  return { ok: true }
})
