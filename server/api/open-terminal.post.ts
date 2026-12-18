import { Effect } from 'effect'
import { existsSync } from 'node:fs'
import { BadRequest } from '../services/Errors'
import { GitExec } from '../utils/git'
import { knownFolder } from '../utils/knownCwd'

/** Body `{ cwd }` → `{ ok }`: opens Ghostty on the Mac at a known project/worktree folder. Same-origin check = access middleware (non-GET). */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ cwd?: unknown }>(event)
  return await run(
    Effect.gen(function* () {
      const cwd = yield* knownFolder(body?.cwd)
      if (!existsSync(cwd)) return yield* new BadRequest({ message: 'Folder is missing' })
      const r = yield* (yield* GitExec)('open', ['-a', 'Ghostty', cwd], { timeout: 10_000 })
      if (!r.ok) return yield* new BadRequest({ message: r.err || 'Could not open Ghostty' })
      return { ok: true }
    }),
    event,
  )
})
