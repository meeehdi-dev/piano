import { Effect } from 'effect'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Agents } from '../server/services/Agents'
import { Chats } from '../server/services/Chats'
import { DbError } from '../server/services/Db'
import { NotFound } from '../server/services/Errors'
import { Projects } from '../server/services/Projects'
import { makeTerminals, Terminals } from '../server/services/Terminals'

// h3 isn't hoisted by pnpm (as vue in vitest.config): the real one, through nuxt
const h3 = createRequire(createRequire(`${process.cwd()}/package.json`).resolve('nuxt/package.json'))('h3')

const calls: string[] = []
/** The id the route handed to `cwdOf`. */
let asked = ''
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
  cwdOf: (id: string) => {
    asked = id
    return id === '/unknown' ? Effect.fail(new NotFound({ message: 'Folder not found' })) : Effect.succeed(tmpdir())
  },
  activate: (id: string) => Effect.sync(() => (calls.push(`activate ${id}`), { ok: true as const })),
}

const projects = {
  cwds: () =>
    Effect.succeed([
      { cwd: '/p', project: '/p' },
      { cwd: '/wt', project: '/p' },
      { cwd: '/kept', project: '/p', branch: 'b' },
      { cwd: '/unsure', project: '/p', branch: 'c' },
      { cwd: '/q', project: '/q' },
    ]),
  // After the delete: `/kept` is still found under another project, `/unsure` cannot be looked up.
  byCwd: (cwd: string) =>
    cwd === '/unsure'
      ? Effect.fail(new DbError({ message: 'locked' }))
      : Effect.succeed(cwd === '/kept' ? { project: { path: '/q' }, branch: 'b' } : undefined),
  remove: (path: string) =>
    path === '/p' ? Effect.succeed({ ok: true as const }) : Effect.fail(new NotFound({ message: 'Project not found' })),
}
const agents = {
  list: () =>
    Effect.succeed([
      { id: 'main', mode: 'primary', folder: '/agent' },
      { id: 'sub', mode: 'subagent', folder: '/q' },
    ]),
  remove: () => Effect.succeed({ ok: true as const }),
}

for (const name of ['defineEventHandler', 'createError', 'getHeader', 'getRouterParam', 'getQuery', 'readBody'])
  vi.stubGlobal(name, h3[name])
vi.stubGlobal('run', (e: Effect.Effect<unknown, unknown, Agents | Chats | Projects | Terminals>) =>
  Effect.runPromise(
    e.pipe(
      Effect.provideService(Agents, agents as any),
      Effect.provideService(Chats, chats as any),
      Effect.provideService(Projects, projects as any),
      Effect.provideService(Terminals, terminals),
    ),
  ),
)
const { default: handler } = await import('../server/api/chats/[id]/terminal.get')
const { default: post } = await import('../server/api/chats/[id]/terminal.post')
const { default: list } = await import('../server/api/terminals.get')
const { default: deleteProject } = await import('../server/api/projects/[id].delete')
const { default: deleteAgent } = await import('../server/api/agents/[id].delete')

/** As the router hands it over: the param is still percent-encoded. */
const call = (route: (e: unknown) => unknown, id: string, body?: object) => {
  const req = { method: 'POST', url: '/', headers: {}, body }
  const event = h3.createEvent(req, new EventEmitter())
  event.context.params = { id: encodeURIComponent(id) }
  return route(event)
}

afterAll(async () => {
  vi.unstubAllGlobals()
  await terminals.dispose()
})

/** Runs the route on a real h3 event over a minimal Node response; closes the stream once it has attached. */
const get = async (query: string, headers: Record<string, string> = {}, id = 'a') => {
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
  event.context.params = { id: encodeURIComponent(id) }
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

describe('folder shells', () => {
  // `%` and a space: decoded exactly once
  const folder = '/x/50%20 off'

  it('starts under the decoded folder without activate; input reaches it', async () => {
    await get('cols=80&rows=24&start=1', {}, folder)
    expect(asked).toBe(folder)
    expect(calls).toEqual(['spawn'])
    expect(terminals.has(tmpdir())).toBe(true) // the key is the folder `cwdOf` returned
    expect(await call(list, '')).toEqual([tmpdir()])
    expect(await call(post, tmpdir(), { data: '', cols: 80, rows: 24 })).toEqual({ ok: true })
    terminals.kill(tmpdir())
  })

  it('an unknown folder is 404 and starts no shell', async () => {
    await expect(get('cols=80&rows=24&start=1', {}, '/unknown')).rejects.toMatchObject({ _tag: 'NotFound' })
    expect(calls).toEqual([])
  })

  it('a project delete keeps the shell of a folder still found, or not looked up', async () => {
    for (const key of ['/p', '/wt', '/kept', '/unsure'])
      terminals.attach(key, () => {}, { cwd: tmpdir(), cols: 80, rows: 24, start: true })
    await call(deleteProject, '/p')
    expect(terminals.folders()).toEqual(['/kept', '/unsure'])
    terminals.kill('/kept')
    terminals.kill('/unsure')
  })

  it('a delete ends the folder shells of the project, its worktrees or the sidebar agent', async () => {
    const start = (key: string) => terminals.attach(key, () => {}, { cwd: tmpdir(), cols: 80, rows: 24, start: true })
    for (const key of ['/p', '/wt', '/q', '/agent']) start(key)
    await expect(call(deleteProject, '/q')).rejects.toBeDefined()
    await call(deleteAgent, 'sub')
    expect(terminals.folders()).toEqual(['/p', '/wt', '/q', '/agent'])
    await call(deleteProject, '/p')
    await call(deleteAgent, 'main')
    expect(terminals.folders()).toEqual(['/q'])
  })
})
