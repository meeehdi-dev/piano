import { Effect } from 'effect'
import { isSidebarAgent } from '../../../shared/types/agent'
import { Agents } from '../../services/Agents'
import { Terminals } from '../../services/Terminals'

// Removes the agent file only; its folder and sessions are left alone.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Effect.gen(function* () {
      const agents = yield* Agents
      const terminals = yield* Terminals
      const agent = (yield* agents.list().pipe(Effect.orElseSucceed(() => []))).find((a) => a.id === id)
      const removed = yield* agents.remove(id)
      // Only a sidebar agent's folder is a terminal target; a subagent's `cwd` may be someone else's.
      if (agent && isSidebarAgent(agent)) terminals.kill(agent.folder)
      return removed
    }),
    event,
  )
})
