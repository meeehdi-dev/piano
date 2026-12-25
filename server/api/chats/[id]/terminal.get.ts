import { Effect } from 'effect'
import { existsSync } from 'node:fs'
import type { TerminalEvent } from '../../../../shared/types/chat'
import { Chats } from '../../../services/Chats'
import { Terminals } from '../../../services/Terminals'
import { crossSite } from '../../../utils/files'

/** A client this far behind is cut off; it reconnects and gets the replay. */
const MAX_WAITING = 1024 * 1024

/** SSE (TerminalEvent). `[id]` = chat id or encodeURIComponent(folder). `?cols=&rows=` required; only `?start=1` may start a shell. `: hb` every 20 s. */
export default defineEventHandler(async (event) => {
  if (crossSite(getHeader(event, 'sec-fetch-site'))) throw createError({ statusCode: 403, message: 'Cross-site read' })
  const id = getRouterParam(event, 'id', { decode: true }) ?? ''
  const q = getQuery(event)
  const { terminals, key, cwd, size } = await run(
    Effect.gen(function* () {
      const terminals = yield* Terminals
      const size = yield* terminals.parseSize(Number(q.cols), Number(q.rows))
      const cwd = yield* Chats.use((c) => c.cwdOf(id))
      const folder = id.startsWith('/')
      // A chat's shell re-activates an archived chat, as a send does; done here so no await splits start and attach.
      if (!folder && q.start === '1' && existsSync(cwd)) yield* Chats.use((c) => c.activate(id))
      return { terminals, key: folder ? cwd : id, cwd, size }
    }),
    event,
  ) // 400 / 404 before the stream starts

  const res = event.node.res
  event._handled = true
  if (res.destroyed) return
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(': ok\n\n')

  await new Promise<void>((resolve) => {
    let closed = false
    let detach = () => {}
    const heartbeat = setInterval(() => res.write(': hb\n\n'), 20_000)
    const done = () => {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      detach()
      resolve()
    }
    res.on('close', done)
    const send = (e: TerminalEvent) => {
      if (closed) return
      if (res.writableLength > MAX_WAITING) {
        res.destroy()
        return done()
      }
      res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      if (e.type === 'exit') {
        res.end()
        done()
      }
    }
    detach = terminals.attach(key, send, { cwd, ...size, start: q.start === '1' })
    if (closed) detach()
  })
})
