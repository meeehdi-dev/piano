import { Effect } from 'effect'
import { findCredsCheck, syncRepo } from '../../utils/git'
import { knownRepoCwd } from '../../utils/knownCwd'

/** Deliberate write+network exception: fetch, pull --rebase, push for one known repo/worktree cwd. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ cwd?: unknown }>(event)
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(knownRepoCwd(body?.cwd).pipe(Effect.flatMap((cwd) => syncRepo(cwd, findCredsCheck()))), event)
})
