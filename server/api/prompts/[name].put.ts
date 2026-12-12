import { PiConfig } from '../../services/PiConfig'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  return await run(
    PiConfig.use((c) => c.prompts.update(getRouterParam(event, 'name') ?? '', body ?? {})),
    event,
  )
})
