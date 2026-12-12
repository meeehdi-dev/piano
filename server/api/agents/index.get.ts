import { Agents } from '../../services/Agents'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Agents.use((a) => a.list()),
    event,
  )
})
