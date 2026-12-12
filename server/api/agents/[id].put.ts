import { Agents } from '../../services/Agents'
import type { AgentInput } from '../../../shared/types/agent'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<Partial<AgentInput>>(event)
  return await run(
    Agents.use((a) => a.update(id, body ?? {})),
    event,
  )
})
