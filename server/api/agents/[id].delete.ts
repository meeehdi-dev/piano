import { Agents } from '../../services/Agents'

// Removes the agent file only; its folder and sessions are left alone.
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  return await run(
    Agents.use((a) => a.remove(id)),
    event,
  )
})
