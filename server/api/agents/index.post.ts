import { Agents } from '../../services/Agents'
import type { AgentInput } from '../../../shared/types/agent'

export default defineEventHandler(async (event) => {
  const body = await readBody<Partial<AgentInput>>(event)
  return await run(
    Agents.use((a) => a.create(body ?? {})),
    event,
  )
})
