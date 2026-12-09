import { Agents } from '../../services/Agents'

// Removes the piano row only; the agent's folder is left alone.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(Agents.use((a) => a.remove(id)), event)
})
