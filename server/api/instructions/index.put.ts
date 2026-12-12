import { PiConfig } from '../../services/PiConfig'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ text?: unknown }>(event)
  return await run(
    PiConfig.use((c) => c.instructions.put(body?.text)),
    event,
  )
})
