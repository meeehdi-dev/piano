import { Agents } from '../../services/Agents'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody<{ name?: unknown; icon?: unknown }>(event)
  return await run(Agents.use((a) => a.update(id, { name: body?.name, icon: body?.icon })), event)
})
