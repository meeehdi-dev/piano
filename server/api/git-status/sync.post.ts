import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { syncBranch } from '../../utils/git'
import { knownRepoCwd } from '../../utils/knownCwd'

/** Pushes or pulls the checked-out branch of one known repo/worktree cwd (non-interactive); git's stderr is the 400 message. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ cwd?: unknown; op?: unknown }>(event)
  return await run(
    Effect.gen(function* () {
      const op = body?.op
      if (op !== 'push' && op !== 'pull') return yield* new BadRequest({ message: 'Invalid operation' })
      yield* syncBranch(yield* knownRepoCwd(body?.cwd), op)
      return { ok: true }
    }),
    event,
  )
})
