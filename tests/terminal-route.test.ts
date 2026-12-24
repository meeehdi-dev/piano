import { Effect } from 'effect'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Chats } from '../server/services/Chats'
import { makeTerminals, Terminals } from '../server/services/Terminals'

// h3 isn't hoisted by pnpm (as vue in vitest.config): the real one, through nuxt
const h3 = createRequire(createRequire(`${process.cwd()}/package.json`).resolve('nuxt/package.json'))('h3')

const calls: string[] = []
const terminals = makeTerminals({
  spawn: () => {
    calls.push('spawn')
    let exit: (e: { exitCode: number }) => void = () => {}
    return {
      onData: () => ({ dispose() {} }),
      onExit: (f: typeof exit) => ((exit = f), { dispose() {} }),
      write: () => {},
      resize: () => {},
      kill: () => exit({ exitCode: 0 }),
    }
  },
})
const chats = {
  cwdOf: () => Effect.succeed(tmpdir()),
  activate: (id: string) => Effect.sync(() => (calls.push(`activate ${id}`), { ok: true as const })),
}

for (const name of ['defineEventHandler', 'createError', 'getHeader', 'getRouterParam', 'getQuery'])
  vi.stubGlobal(name, h3[name])
vi.stubGlobal('run', (e: Effect.Effect<unknown, unknown, Chats | Terminals>) =>
  Effect.runPromise(e.pipe(Effect.provideService(Chats, chats as any), Effect.provideService(Terminals, terminals))),
)
const { default: handler } = await import('../server/api/chats/[id]/terminal.get')

afterAll(async () => {
  vi.unstubAllGlobals()
  await terminals.dispose()
})

/** Runs the route on a real h3 event over a minimal Node response; closes the stream once it has attached. */
const get = async (query: string, headers: Record<string, string> = {}) => {
  calls.length = 0
  let body = ''
  const res = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableLength: 0,
    writeHead: () => {},
    write: (s: string) => {
      body += s
      if (s.startsWith('event: replay')) queueMicrotask(() => res.emit('close'))
      return true
    },
    end: () => {},
  })
  const event = h3.createEvent({ method: 'GET', url: `/api/chats/a/terminal?${query}`, headers }, res)
  event.context.params = { id: 'a' }
  await handler(event)
  return body
}

describe('GET /api/chats/:id/terminal', () => {
  it('refuses a cross-site read with 403 and touches nothing', async () => {
    await expect(get('cols=80&rows=24&start=1', { 'sec-fetch-site': 'cross-site' })).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(calls).toEqual([])
  })

  it('starts no shell and activates nothing without start=1', async () => {
    expect(await get('cols=80&rows=24')).toContain('event: exit')
    expect(calls).toEqual([])
  })

  it('with start=1 activates the chat, then starts the shell or rejoins it', async () => {
    await get('cols=80&rows=24&start=1')
    expect(calls).toEqual(['activate a', 'spawn'])
    await get('cols=80&rows=24&start=1')
    expect(calls).toEqual(['activate a'])
  })
})
