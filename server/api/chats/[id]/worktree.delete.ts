import { Chats } from '../../../services/Chats'

/** Close the worktree chat → `{ id, branchKept? }`, or with `?trash=1` every chat in it is trashed too → `{ trashed, branchKept? }` (the forked repo chat's id; `branchKept` = git's reason the branch stayed). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const discard = getQuery(event).discard === '1'
  const trash = getQuery(event).trash === '1'
  return await run(
    Chats.use((c) => c.closeWorktree(id, discard, trash)),
    event,
  )
})
