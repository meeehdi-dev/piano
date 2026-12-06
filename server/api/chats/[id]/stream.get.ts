import { Effect, Fiber, Stream } from 'effect'
import { Chats } from '../../../services/Chats'

/** SSE. ?since=<cursor> → `event: update` with ChatUpdate; `: hb` comment every 20s; `event: error` then close on failure. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  const raw = getQuery(event).since
  if (raw !== undefined && !(typeof raw === 'string' && /^\d+$/.test(raw))) throw createError({ statusCode: 400, message: 'since must be an integer' })
  const since = raw === undefined ? undefined : Number(raw)
  await run(Chats.get(user.id, id), event) // 404 before the stream starts

  const res = event.node.res
  // Attach before forking; a close before `onClose` is wired is caught by the `req.destroyed` check below.
  let onClose = () => {}
  event.node.req.on('close', () => onClose())
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(': ok\n\n')
  event._handled = true

  const frames = Chats.watch(user.id, id, since).pipe(
    Stream.map((u) => `event: update\ndata: ${JSON.stringify(u)}\n\n`),
    Stream.merge(Stream.tick('20 seconds').pipe(Stream.map(() => ': hb\n\n')), { haltStrategy: 'left' }),
    Stream.runForEach((f) => Effect.sync(() => void res.write(f))),
    Effect.catchCause((c) => Effect.sync(() => {
      console.error('[piano] stream failed', c)
      res.write(`event: error\ndata: ${JSON.stringify({ message: 'Stream failed' })}\n\n`)
    })),
  )
  const fiber = getRuntime().runFork(frames)
  await new Promise<void>((resolve) => {
    const done = () => { void Effect.runPromise(Fiber.interrupt(fiber)); if (!res.writableEnded) res.end(); resolve() }
    onClose = done
    if (event.node.req.destroyed) done()
    void Effect.runPromise(Fiber.await(fiber)).then(done)
  })
})
