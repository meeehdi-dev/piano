import { Chats } from '../../services/Chats'

/** Body `{ provider, modelId, thinkingLevel? }` sets the model (returns it); otherwise `{ name?, icon? }` edits the chat (returns `{ ok: true }`). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readBody(event)
  const model = body && typeof body === 'object' && 'provider' in body
  return model
    ? await run(
        Chats.use((c) => c.patch(id, body)),
        event,
      )
    : await run(
        Chats.use((c) => c.edit(id, body)),
        event,
      )
})
