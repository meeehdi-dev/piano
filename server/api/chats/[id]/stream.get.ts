import { Effect, Fiber, Stream } from 'effect'
import { Chats } from '../../../services/Chats'

/** SSE. `?since=<cursor>` → `event: update` (ChatUpdate); `: hb` comment every 20 s; `event: error` then close on failure. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  const raw = getQuery(event).since
  if (raw !== undefined && !(typeof raw === 'string' && /^\d+$/.test(raw)))
    throw createError({ statusCode: 400, message: 'since must be an integer' })
  const since = raw === undefined ? undefined : Number(raw)
  const frames = await run(
    Chats.use((c) => c.watch(id, since)),
    event,
  ) // 404 before the stream starts

  const res = event.node.res
  // Wire `close` before anything async so an early disconnect is never missed.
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

  const program = frames.pipe(
    Stream.map((u) => `event: update\ndata: ${JSON.stringify(u)}\n\n`),
    Stream.merge(Stream.tick('20 seconds').pipe(Stream.map(() => ': hb\n\n')), { haltStrategy: 'left' }),
    Stream.runForEach((f) => Effect.sync(() => void res.write(f))),
    Effect.catchCause(() =>
      Effect.sync(() => {
        res.write(`event: error\ndata: ${JSON.stringify({ message: 'Stream failed' })}\n\n`)
      }),
    ),
  )
  const fiber = getRuntime().runFork(program)
  await new Promise<void>((resolve) => {
    const done = () => {
      void Effect.runPromise(Fiber.interrupt(fiber))
      if (!res.writableEnded) res.end()
      resolve()
    }
    onClose = done
    if (event.node.req.destroyed) done()
    void Effect.runPromise(Fiber.await(fiber)).then(done)
  })
})
