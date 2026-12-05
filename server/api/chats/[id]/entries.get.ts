import { Chats } from '../../../services/Chats'

/** ?before=<entry id>&limit=<1..200, default 50> → ChatEntriesPage */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const q = getQuery(event)
  const num = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined)
  if ((q.before !== undefined && num(q.before) === undefined) || (q.limit !== undefined && num(q.limit) === undefined)) {
    throw createError({ statusCode: 400, message: 'before and limit must be integers' })
  }
  const limit = Math.min(Math.max(num(q.limit) ?? 50, 1), 200)
  return run(Chats.entries(user.id, getRouterParam(event, 'id') ?? '', { before: num(q.before), limit }), event)
})
