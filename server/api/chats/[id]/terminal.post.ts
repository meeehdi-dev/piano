import { Terminals } from '../../../services/Terminals'

/** Body TerminalInput: sets the size, then writes `data`. 400 bad body, 409 no shell. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody(event)
  return await run(
    Terminals.use((t) => t.input(id, body)),
    event,
  )
})
