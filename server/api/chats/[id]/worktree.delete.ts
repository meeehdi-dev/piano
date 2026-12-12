import { Chats } from '../../../services/Chats'

/** Close the worktree chat → `{ id, branchKept? }` (the forked repo chat's id; `branchKept` = git's reason the branch stayed). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const discard = getQuery(event).discard === '1'
  return await run(
    Chats.use((c) => c.closeWorktree(id, discard)),
    event,
  )
})
