import { PiConfig } from '../../services/PiConfig'

export default defineEventHandler(async (event) => {
  return await run(
    PiConfig.use((c) => c.skills.remove(getRouterParam(event, 'name') ?? '')),
    event,
  )
})
