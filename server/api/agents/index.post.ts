import { Agents } from '../../services/Agents'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ name?: unknown; icon?: unknown; cwd?: unknown; instructions?: unknown }>(event)
  return await run(Agents.use((a) => a.create({ name: body?.name, icon: body?.icon, cwd: body?.cwd, instructions: body?.instructions })), event)
})
