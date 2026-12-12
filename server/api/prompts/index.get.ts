import { PiConfig } from '../../services/PiConfig'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    PiConfig.use((c) => c.prompts.list()),
    event,
  )
})
