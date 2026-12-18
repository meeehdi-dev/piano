import { Chats } from '../services/Chats'

/** Close a worktree by path (`?cwd=<path>&discard=1`) → `{ branchKept? }`; 409 while chats are in it. */
export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  return await run(
    Chats.use((c) => c.closeWorktreeAt(q.cwd, q.discard === '1')),
    event,
  )
})
