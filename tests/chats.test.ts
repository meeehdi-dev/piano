import { Effect, Fiber, Stream } from 'effect'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { ChatUpdate } from '../shared/types/chat'
import { computeStatus, makeChats } from '../server/services/Chats'
import { makeAgents } from '../server/services/Agents'
import { makePiConfig } from '../server/services/PiConfig'
import { makeDb, migrate } from '../server/services/Db'
import { listTargets } from '../server/utils/targets'
import { makePi, type PiApi } from '../server/services/Pi'
import { fakeGit } from './fake-git'
import { DETACHED } from '../shared/types/project'
import { makeProjects } from '../server/services/Projects'
import { Sessions } from '../server/services/Sessions'
import { sessionDirName } from '../server/utils/sessionFile'

const FAKE_PI = resolve(__dirname, 'fixtures/fake-pi.mjs')
chmodSync(FAKE_PI, 0o755)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 4000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await sleep(10)
  }
}
const fail = async <A, E>(e: Effect.Effect<A, E, never>) => (await Effect.runPromise(Effect.flip(e))) as any

const line = (o: object) => JSON.stringify(o) + '\n'
const header = (id: string, cwd: string) =>
  line({ type: 'session', version: 3, id, timestamp: '2026-01-01T10:00:00.000Z', cwd })
const user = (id: string, parent: string | null, text: string) =>
  line({
    type: 'message',
    id,
    parentId: parent,
    timestamp: '2026-01-01T10:00:01.000Z',
    message: { role: 'user', content: text },
  })
const asst = (id: string, parent: string, text: string, at = '2026-01-01T10:00:02.000Z') =>
  line({
    type: 'message',
    id,
    parentId: parent,
    timestamp: at,
    message: { role: 'assistant', content: [{ type: 'text', text }], provider: 'p', model: 'm', stopReason: 'stop' },
  })

const rig = (
  opts: {
    spyPi?: (pi: PiApi) => PiApi
    trust?: { required: boolean }
    newChat?: boolean
    env?: NodeJS.ProcessEnv
    authRetryMs?: number[]
  } = {},
) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'piano-chats-')))
  const root = join(dir, 'sessions')
  const chatsCwd = join(dir, 'chats')
  const other = join(dir, 'other')
  for (const d of [root, chatsCwd, other]) mkdirSync(d, { recursive: true })
  const piLog = join(dir, 'pi.log')
  writeFileSync(piLog, '')
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  migrate(raw)
  const db = makeDb(raw)
  const trustState = { required: opts.trust?.required ?? false }
  let pi = makePi({
    piBin: FAKE_PI,
    agentDir: dir,
    idleMs: 60_000,
    env: { ...process.env, FAKE_PI_LOG: piLog, FAKE_PI_DIR: dir, FAKE_PI_SESSIONS: root, ...opts.env },
    ...(opts.authRetryMs ? { authRetryMs: opts.authRetryMs } : {}),
    agentArgs: (c) => Effect.runPromise(agents.spawnArgs(c)),
    trust: { check: async (c) => ({ required: trustState.required, cwd: c }) },
    ...(opts.newChat
      ? { ext: { extension: '/x/piano.ts', targets: () => Effect.runPromise(listTargets(projects, agents)) } }
      : {}),
  })
  if (opts.spyPi) pi = opts.spyPi(pi)
  const fake = fakeGit()
  const projects = makeProjects(db, fake.exec, { home: dir, dataDir: join(dir, 'data') })
  const trash = join(dir, 'trash')
  mkdirSync(trash)
  const trashBin = join(dir, 'trash.sh')
  writeFileSync(trashBin, `#!/bin/sh\nmv "$1" "${trash}/"\n`)
  chmodSync(trashBin, 0o755)
  const sessions = Effect.runSync(
    Effect.gen(function* () {
      return yield* Sessions
    }).pipe(Effect.provide(Sessions.layerWith(root))),
  )
  const cfg = makePiConfig({ agentDir: join(dir, 'agent'), dataDir: join(dir, 'data') })
  const agents = makeAgents(db, cfg, projects, join(dir, 'data'), dir)
  Effect.runSync(agents.create({ name: 'general', description: 'General', cwd: chatsCwd, mode: 'primary' }))
  const shells = new Set<string>()
  const chats = makeChats({
    db,
    sessions,
    pi,
    projects,
    agents,
    terminals: {
      has: (id) => shells.has(id),
      kill: (id) => void shells.delete(id),
      move: (from, to) => shells.delete(from) && !!shells.add(to),
    },
    chatsCwd,
    dataDir: join(dir, 'data'),
    trashBin,
    gitExec: fake.exec,
  })

  const chatFile = (id: string, body: string, cwd = chatsCwd) => {
    const d = join(root, sessionDirName(cwd))
    mkdirSync(d, { recursive: true })
    const f = join(d, `2026-01-01T10-00-00-000Z_${id}.jsonl`)
    writeFileSync(f, header(id, cwd) + body)
    return f
  }
  const piLogs = () =>
    readFileSync(piLog, 'utf8')
      .split('\n')
      .slice(0, -1) // a last line without its line end is still being written
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  return {
    agents,
    cfg,
    shells,
    fake,
    dir,
    root,
    db,
    sessions,
    trashBin,
    trustState,
    projects,
    chatsCwd,
    other,
    raw,
    pi,
    chats,
    chatFile,
    piLogs,
    trash,
    close: () => pi.closeAll(),
  }
}
const ID = 'chat-1'
const BASIC = user('u1', null, 'hello') + asst('a1', 'u1', 'hi there')
const body = (text: string, requestId = Math.random().toString(36)) => ({ text, requestId })

describe('computeStatus', () => {
  it('blocked > running > done > idle', () => {
    expect(computeStatus({ running: true, blocked: true })).toBe('blocked')
    expect(computeStatus({ running: true, blocked: false, lastAssistantAt: 5, seenAt: 1 })).toBe('running')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5, seenAt: 1 })).toBe('done')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5, seenAt: 5 })).toBe('idle')
    expect(computeStatus({ running: false, blocked: false, lastAssistantAt: 5 })).toBe('idle')
    expect(computeStatus({ running: false, blocked: false })).toBe('idle')
  })
})

describe('Chats: process and cwd', () => {
  it('unknown or unsafe id → NotFound', async () => {
    const r = rig()
    expect((await fail(r.chats.get('nope')))._tag).toBe('NotFound')
    expect((await fail(r.chats.get('../x')))._tag).toBe('NotFound')
  })
})

describe('Chats: create', () => {
  it('rejects a cwd outside the chats folder and projects (400); accepts a project folder', async () => {
    const r = rig()
    expect((await fail(r.chats.create({ text: 'hi', cwd: r.other })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: 'hi', cwd: 'rel' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: '  ' })))._tag).toBe('BadRequest')
    await Effect.runPromise(r.projects.create({ path: r.other, name: 'P' }))
    const { id } = await Effect.runPromise(r.chats.create({ text: 'hi', cwd: r.other }))
    expect(r.piLogs().find((l) => l.kind === 'start').cwd).toBe(r.other)
    expect((await Effect.runPromise(r.chats.get(id))).project).toEqual({
      path: r.other,
      name: 'P',
      icon: null,
      git: false,
    })
    await r.close()
  })

  it('creates in the chats cwd, lists it before pi writes the file, sets the picked model', async () => {
    const r = rig()
    const { id } = await Effect.runPromise(
      r.chats.create({
        text: 'hold first message',
        model: { provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'high' },
      }),
    )
    expect(id).toBe('sid-1')
    const cmds = r
      .piLogs()
      .filter((l) => l.kind === 'cmd')
      .map((l) => l.type)
    expect(cmds.indexOf('set_model')).toBeLessThan(cmds.indexOf('prompt'))
    expect(r.piLogs().find((l) => l.kind === 'start').argv).not.toContain('--session')
    expect(await Effect.runPromise(r.chats.list())).toMatchObject([
      { id, title: 'hold first message', status: 'running' },
    ])
    expect(await Effect.runPromise(r.chats.get(id))).toMatchObject({
      cwd: r.chatsCwd,
      title: 'hold first message',
      prompts: ['hold first message'],
    })
    await r.close()
  })

  it('trust needed → TrustRequired (409 code), nothing spawned', async () => {
    const r = rig()
    const p = makePi({
      piBin: FAKE_PI,
      agentDir: r.dir,
      env: { ...process.env, FAKE_PI_LOG: join(r.dir, 'pi.log') },
      trust: { check: async (c) => ({ required: true, cwd: c }) },
    })
    const chats = makeChats({
      db: makeDb(r.raw),
      sessions: Effect.runSync(
        Effect.gen(function* () {
          return yield* Sessions
        }).pipe(Effect.provide(Sessions.layerWith(join(r.dir, 'sessions')))),
      ),
      pi: p,
      projects: makeProjects(makeDb(r.raw), undefined, r.fake.exec),
      agents: r.agents,
      chatsCwd: r.chatsCwd,
      gitExec: r.fake.exec,
    })
    const e = await fail(chats.create({ text: 'hi' }))
    expect(e).toMatchObject({ _tag: 'TrustRequired', cwd: r.chatsCwd })
    expect(r.piLogs()).toEqual([])
  })
})

describe('Chats: messages', () => {
  it('respawns a pi that started without a model; gives up after 3 spawns without inventing an error', async () => {
    const a = rig({ env: { FAKE_PI_NO_MODEL_STARTS: '1' }, authRetryMs: [1, 1] })
    a.chatFile(ID, BASIC)
    expect(await Effect.runPromise(a.chats.send(ID, body('hi')))).toEqual({ disposition: 'started' })
    expect(a.piLogs().filter((l) => l.kind === 'start')).toHaveLength(2) // stops once a model shows up
    const la = a.piLogs()
    expect(la.findIndex((l) => l.kind === 'cmd' && l.type === 'prompt')).toBeGreaterThan(
      la.map((l) => l.kind).lastIndexOf('start'),
    )
    const b = rig({ env: { FAKE_PI_NO_MODEL_STARTS: '99' }, authRetryMs: [1, 1] })
    b.chatFile(ID, BASIC)
    expect(await Effect.runPromise(b.chats.send(ID, body('hi')))).toEqual({ disposition: 'started' })
    expect(b.piLogs().filter((l) => l.kind === 'start')).toHaveLength(3)
  })

  it('fork is never retried: one spawn, one forked session file', async () => {
    const r = rig({ env: { FAKE_PI_NO_MODEL_STARTS: '99' }, authRetryMs: [1, 1] })
    const src = r.chatFile(ID, BASIC)
    const f = await r.pi.fork({ cwd: r.other, source: src })
    expect(r.piLogs().filter((l) => l.kind === 'start' && l.argv.includes('--fork'))).toHaveLength(1)
    expect(readdirSync(dirname(f.sessionFile)).filter((n) => n.endsWith('.jsonl'))).toHaveLength(1)
  })

  it('idle → started; running → prompt with streamingBehavior steer; abort clears queue first and returns texts', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect(await Effect.runPromise(r.chats.send(ID, body('hold please')))).toEqual({ disposition: 'started' })
    expect(await Effect.runPromise(r.chats.send(ID, body('second')))).toEqual({ disposition: 'queued' })
    const prompts = r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'prompt')
    expect(prompts[0].streamingBehavior).toBeUndefined()
    expect(prompts[1].streamingBehavior).toBe('steer')
    expect(await Effect.runPromise(r.chats.abort(ID))).toEqual({ cleared: ['second'] })
    const order = r
      .piLogs()
      .filter((l) => l.kind === 'cmd')
      .map((l) => l.type)
    expect(order.indexOf('clear_queue')).toBeLessThan(order.indexOf('abort'))
    await r.close()
  })

  it('dequeue takes one queued message back without abort; bad body → 400', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('hold please')))
    await Effect.runPromise(r.chats.send(ID, body('second')))
    expect(await Effect.runPromise(r.chats.dequeue(ID, { index: 0, text: 'second' }))).toEqual({ cleared: ['second'] })
    expect(
      r
        .piLogs()
        .filter((l) => l.kind === 'cmd')
        .map((l) => l.type),
    ).not.toContain('abort')
    expect((await fail(r.chats.dequeue(ID, { index: 0 })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.dequeue(ID, { index: -1, text: 'x' })))._tag).toBe('BadRequest')
    await r.close()
  })

  it('dequeue without a body restores all; no process → []; non-object body → 400', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect(await Effect.runPromise(r.chats.dequeue(ID))).toEqual({ cleared: [] })
    await Effect.runPromise(r.chats.send(ID, body('hold please')))
    await Effect.runPromise(r.chats.send(ID, body('second')))
    await Effect.runPromise(r.chats.send(ID, body('third')))
    expect(await Effect.runPromise(r.chats.dequeue(ID, {}))).toEqual({ cleared: ['second', 'third'] })
    for (const bad of ['x', ['a']]) expect((await fail(r.chats.dequeue(ID, bad)))._tag).toBe('BadRequest')
    await r.close()
  })

  it('a retried requestId does not prompt twice', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    const b = body('hello', 'req-1')
    await Effect.runPromise(r.chats.send(ID, b))
    await Effect.runPromise(r.chats.send(ID, b))
    expect(r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'prompt')).toHaveLength(1)
    await r.close()
  })

  it('foreign append between prompts → process closed and respawned', async () => {
    const r = rig()
    const file = r.chatFile(
      ID,
      BASIC +
        line({ type: 'session_info', id: 'n1', parentId: 'a1', timestamp: '2026-01-01T10:00:03.000Z', name: 'named' }),
    )
    await Effect.runPromise(r.chats.send(ID, body('one')))
    await until(() => r.piLogs().some((l) => l.kind === 'cmd') && !readFileSync(file, 'utf8').includes('zzz'))
    await until(() => r.pi.live(file).status === 'idle')
    await sleep(100) // settle handler records the size
    await Effect.runPromise(r.chats.send(ID, body('two')))
    expect(r.piLogs().filter((l) => l.kind === 'start')).toHaveLength(1) // our own writes: no respawn
    await until(() => r.pi.live(file).status === 'idle')
    await sleep(100)
    appendFileSync(file, user('zzz', 'n1', 'from the terminal'))
    await Effect.runPromise(r.chats.send(ID, body('three')))
    expect(r.piLogs().filter((l) => l.kind === 'start')).toHaveLength(2)
    await r.close()
  })
})

describe('Chats: model patch, seen, dialog', () => {
  it('patch sets model then thinking; validates against pi models', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect((await fail(r.chats.patch(ID, { provider: 'x', modelId: 'y' })))._tag).toBe('BadRequest')
    expect(
      (await fail(r.chats.patch(ID, { provider: 'claude-code', modelId: 'claude-haiku-4-5', thinkingLevel: 'high' })))
        ._tag,
    ).toBe('BadRequest')
    await Effect.runPromise(
      r.chats.patch(ID, { provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'high' }),
    )
    const cmds = r.piLogs().filter((l) => l.kind === 'cmd')
    expect(cmds.find((c) => c.type === 'set_model')).toMatchObject({
      provider: 'claude-code',
      modelId: 'claude-opus-5-5',
    })
    expect(cmds.find((c) => c.type === 'set_thinking_level').level).toBe('high')
    await r.close()
  })

  it('seen flips done → idle', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    r.raw.prepare('INSERT INTO session_seen VALUES (?, ?)').run(ID, 1) // before the 2026 reply
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('done')
    await Effect.runPromise(r.chats.seen(ID))
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('idle')
  })

  it('dialog → blocked status; answer resumes', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('dialog')))
    await until(() => !!r.pi.live(readdirFile(r)).dialogs.length)
    expect((await Effect.runPromise(r.chats.list()))[0]!.status).toBe('blocked')
    await Effect.runPromise(r.chats.answerUi(ID, { requestId: 'ui1', value: 'Allow' }))
    expect((await fail(r.chats.answerUi(ID, { requestId: 'ui1', value: 'Allow' })))._tag).toBe('Conflict')
    await r.close()
  })
})
const readdirFile = (r: ReturnType<typeof rig>) =>
  join(r.dir, 'sessions', sessionDirName(r.chatsCwd), `2026-01-01T10-00-00-000Z_${ID}.jsonl`)

describe('Chats: auto title', () => {
  const rigT = () => {
    const calls: string[] = []
    const r = rig({
      spyPi: (pi) =>
        ({
          ...pi,
          autoTitle: async (a) => {
            calls.push(a.user)
            return { title: 'T', icon: 'rocket' }
          },
        }) as PiApi,
    })
    return Object.assign(r, { calls })
  }

  it('create: one call with the first prompt; later sends make none', async () => {
    const r = rigT()
    const { id } = await Effect.runPromise(r.chats.create({ text: 'first message' }))
    await until(() => r.calls.length > 0)
    await until(() => r.raw.prepare('SELECT 1 FROM chat_icon').get() !== undefined)
    expect((await Effect.runPromise(r.chats.list())).map((c) => c.icon)).toEqual(['rocket'])
    await Effect.runPromise(r.chats.send(id!, body('again')))
    await sleep(500)
    expect(r.calls).toEqual(['first message'])
    await r.close()
  })

  it('send to an existing unnamed chat makes no call', async () => {
    const r = rigT()
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('go')))
    await sleep(500)
    expect(r.calls).toEqual([])
    await r.close()
  })
})

describe('Chats: delete', () => {
  it('delete moves the file to the trash and forgets seen; not while running, releases an idle process', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.seen(ID))
    r.raw.prepare('INSERT INTO chat_icon (session_id, icon) VALUES (?, ?)').run(ID, 'rocket')
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect((await fail(r.chats.remove(ID)))._tag).toBe('Conflict')
    expect(existsSync(file)).toBe(true)
    await until(() => r.pi.live(file).text !== '') // the turn reached the hold, so abort ends it
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await until(() => r.pi.live(file).status !== 'running')
    expect(r.pi.has(file)).toBe(true)
    await Effect.runPromise(r.chats.remove(ID))
    expect(existsSync(file)).toBe(false)
    expect(existsSync(join(r.trash, file.split('/').pop()!))).toBe(true)
    expect(r.raw.prepare('SELECT 1 FROM session_seen WHERE session_id = ?').get(ID)).toBeUndefined()
    expect(r.raw.prepare('SELECT 1 FROM chat_icon WHERE session_id = ?').get(ID)).toBeUndefined()
    expect((await fail(r.chats.get(ID)))._tag).toBe('NotFound')
  })

  it('terminal flag; archive and delete end the shell, a refused delete keeps it', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    r.chatFile('chat-2', BASIC)
    const flags = async () =>
      Object.fromEntries((await Effect.runPromise(r.chats.list())).map((c) => [c.id, c.terminal]))
    r.shells.add(ID).add('chat-2')
    expect(await flags()).toEqual({ [ID]: true, 'chat-2': true })
    expect(await Effect.runPromise(r.chats.cwdOf(ID))).toBe(r.chatsCwd)

    await Effect.runPromise(r.chats.close(ID))
    expect(await flags()).toEqual({ [ID]: undefined, 'chat-2': true })

    await Effect.runPromise(r.chats.send('chat-2', body('hold')))
    expect((await fail(r.chats.remove('chat-2')))._tag).toBe('Conflict')
    expect([...r.shells]).toEqual(['chat-2'])

    r.shells.add(ID)
    await Effect.runPromise(r.chats.remove(ID))
    expect(existsSync(file)).toBe(false)
    expect([...r.shells]).toEqual(['chat-2'])
    await r.close()
  })

  it('create with terminal: true takes only the shell of its own folder', async () => {
    const r = rig()
    await Effect.runPromise(r.projects.create({ path: r.other, name: 'P' }))
    r.shells.add(r.other).add(r.chatsCwd)

    const plain = await Effect.runPromise(r.chats.create({ text: 'hi', cwd: r.other }))
    expect(plain).not.toHaveProperty('terminal')
    expect((await fail(r.chats.create({ text: '  ', cwd: r.other, terminal: true })))._tag).toBe('BadRequest')
    expect([...r.shells]).toEqual([r.other, r.chatsCwd])

    const made = await Effect.runPromise(r.chats.create({ text: 'hi', cwd: `${r.other}/`, terminal: true }))
    expect(made).toMatchObject({ terminal: true })
    expect([...r.shells]).toEqual([r.chatsCwd, made.id])
    // no shell left in that folder
    const next = await Effect.runPromise(r.chats.create({ text: 'hi', cwd: r.other, terminal: true }))
    expect(next).not.toHaveProperty('terminal')
    await r.close()
  })

  it('a handled message leaves the shell with the folder', async () => {
    const r = rig({
      spyPi: (pi) =>
        ({ ...pi, start: async (a: any) => ({ ...(await pi.start(a)), disposition: 'handled' }) }) as PiApi,
    })
    r.shells.add(r.chatsCwd)
    expect(await Effect.runPromise(r.chats.create({ text: 'cmd', terminal: true }))).toEqual({
      id: null,
      disposition: 'handled',
    })
    expect([...r.shells]).toEqual([r.chatsCwd])
    await r.close()
  })

  it('cwdOf accepts a folder that create accepts; others are NotFound', async () => {
    const r = rig()
    expect(await Effect.runPromise(r.chats.cwdOf(`${r.chatsCwd}/`))).toBe(r.chatsCwd)
    expect((await fail(r.chats.cwdOf(r.other)))._tag).toBe('NotFound')
    await Effect.runPromise(r.projects.create({ path: r.other, name: 'P' }))
    expect(await Effect.runPromise(r.chats.cwdOf(r.other))).toBe(r.other)
  })

  it('pending placeholder: not added when handled; expires after 3 min without a file', async () => {
    const r = rig({
      spyPi: (pi) =>
        ({ ...pi, start: async (a: any) => ({ ...(await pi.start(a)), disposition: 'handled' }) }) as PiApi,
    })
    const made0 = await Effect.runPromise(r.chats.create({ text: 'cmd' }))
    expect(made0).toEqual({ id: null, disposition: 'handled' })
    expect(await Effect.runPromise(r.chats.list())).toHaveLength(0)
    await r.close()
    const r2 = rig()
    const made = await Effect.runPromise(r2.chats.create({ text: 'hello' }))
    expect(await Effect.runPromise(r2.chats.list())).toHaveLength(1)
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 4 * 60_000)
    try {
      expect(await Effect.runPromise(r2.chats.list())).toHaveLength(0)
      expect((await fail(r2.chats.get(made.id)))._tag).toBe('NotFound')
    } finally {
      spy.mockRestore()
    }
    await r2.close()
  })

  it('track: no subscription left once the process is gone', async () => {
    let subs = 0
    const r = rig({
      spyPi: (pi) =>
        ({
          ...pi,
          subscribe: (f: string, cb: any) => {
            subs++
            const off = pi.subscribe(f, cb)
            return () => {
              subs--
              off()
            }
          },
        }) as PiApi,
    })
    const file = r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect(subs).toBe(1)
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await r.pi.release(file)
    await until(() => !r.pi.has(file))
    await until(() => subs === 0)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    expect(subs).toBe(1)
    await r.close()
  })
})

describe('Chats: models', () => {
  it('returns pi models and settings defaults', async () => {
    const r = rig()
    writeFileSync(
      join(r.dir, 'settings.json'),
      JSON.stringify({
        defaultProvider: 'claude-code',
        defaultModel: 'claude-opus-5-5',
        defaultThinkingLevel: 'medium',
      }),
    )
    const m = await Effect.runPromise(r.chats.models())
    expect(m.models.map((x) => x.modelId)).toEqual(['claude-haiku-4-5', 'claude-opus-5-5'])
    expect(m.defaults).toEqual({ provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'medium' })
  })
})

describe('Chats: stream', () => {
  const collect = (r: ReturnType<typeof rig>, since?: number) => {
    const frames: ChatUpdate[] = []
    const fiber = Effect.runFork(
      Effect.flatMap(r.chats.watch(ID, since), (s) =>
        Stream.runForEach(s, (u) => Effect.sync(() => void frames.push(u))),
      ),
    )
    return { frames, stop: () => Effect.runPromise(Fiber.interrupt(fiber)) }
  }

  it('first frame, since catch-up, live tail, reset on shrink, status in every frame', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const a = collect(r)
    await until(() => a.frames.length >= 1)
    expect(a.frames[0]).toMatchObject({ cursor: 2, status: 'idle', queued: [] })
    expect(a.frames[0]!.messages.map((m) => m.seq)).toEqual([1, 2])

    appendFileSync(file, user('u2', 'a1', 'more'))
    await until(() => a.frames.some((f) => f.messages.some((m) => m.id === 'u2')))
    const live = a.frames.find((f) => f.messages.some((m) => m.id === 'u2'))!
    expect(live.messages.map((m) => m.id)).toEqual(['u2'])
    expect(live.cursor).toBe(3)

    const b = collect(r, 3) // reconnect with the cursor: only seq >= 3
    await until(() => b.frames.length >= 1)
    expect(b.frames[0]!.messages.map((m) => m.id)).toEqual(['u2'])
    expect(b.frames[0]!.reset).toBeUndefined()
    const c = collect(r, 99) // cursor beyond the file → reset
    await until(() => c.frames.length >= 1)
    expect(c.frames[0]).toMatchObject({ reset: true })
    expect(c.frames[0]!.messages).toHaveLength(3)

    writeFileSync(file, header(ID, r.chatsCwd) + user('u1', null, 'hello')) // rewrite, shorter
    await until(() => a.frames.some((f) => f.reset))
    expect(a.frames.find((f) => f.reset)!.messages.map((m) => m.id)).toEqual(['u1'])
    await Promise.all([a.stop(), b.stop(), c.stop()])
  })

  it('follows pi live state and queued texts', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const a = collect(r)
    await until(() => a.frames.length >= 1)
    await Effect.runPromise(r.chats.send(ID, body('hold')))
    await until(() => a.frames.some((f) => f.live.status === 'running'))
    expect(a.frames.at(-1)!.status).toBe('running')
    await Effect.runPromise(r.chats.send(ID, body('next')))
    await until(() => a.frames.some((f) => (f.queued ?? []).includes('next')))
    await r.chats.abort(ID).pipe(Effect.runPromise)
    await r.pi.release(file)
    await until(() => !r.pi.has(file))
    await a.stop()
    await r.close()
  })

  it('alive while pi runs, gone after close; the stream holds the process', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const a = collect(r)
    await until(() => a.frames.length >= 1)
    expect(a.frames[0]!.alive).toBeUndefined()
    await Effect.runPromise(r.chats.send(ID, body('hi')))
    await until(() => a.frames.some((f) => f.alive))
    await r.pi.release(file)
    await until(() => !r.pi.has(file))
    await until(() => a.frames.at(-1)!.alive === undefined)
    await a.stop()
    await r.close()
  })

  it('cleans up on disconnect, including an immediate one', async () => {
    let subs = 0
    const r = rig({
      spyPi: (pi) =>
        ({
          ...pi,
          subscribe: (f: string, cb: any) => {
            subs++
            const off = pi.subscribe(f, cb)
            return () => {
              subs--
              off()
            }
          },
        }) as PiApi,
    })
    r.chatFile(ID, BASIC)
    const a = collect(r)
    await a.stop() // interrupted before the first frame
    const b = collect(r)
    await until(() => b.frames.length >= 1)
    await b.stop()
    await sleep(100)
    expect(subs).toBe(0)
    const n = b.frames.length
    await sleep(1200)
    expect(b.frames.length).toBe(n)
  })
})

const mkRepo = (dir: string, fake: ReturnType<typeof fakeGit>) => {
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  fake.repos.add(repo)
  fake.branches.add('main')
  return repo
}
const go = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e)

describe('Chats: repo groups and move to worktree', () => {
  const setup = async (opts: Parameters<typeof rig>[0] = {}) => {
    const r = rig(opts)
    const repo = mkRepo(r.dir, r.fake)
    const p = await go(r.projects.create({ path: repo, name: 'P' }))
    const wt = join(r.dir, 'data', 'worktrees', 'repo', 'feat-x')
    return { ...r, repo, wt, project: p }
  }

  it('list tags bucket, project and worktree chats; ?project filters', async () => {
    const r = await setup()
    await go(r.projects.rememberWorktree(r.repo, '/gone/wt', 'old'))
    r.chatFile('b1', BASIC)
    r.chatFile('r1', BASIC, r.repo)
    r.chatFile('w1', BASIC, '/gone/wt')
    const all = await go(r.chats.list())
    const by = Object.fromEntries(all.map((c) => [c.id, c]))
    expect(by.b1).toMatchObject({ cwd: r.chatsCwd })
    expect(by.b1.project).toBeUndefined()
    expect(by.r1).toMatchObject({ cwd: r.repo, project: r.repo })
    expect(by.w1).toMatchObject({ cwd: '/gone/wt', project: r.repo, branch: 'old', missing: true })
    expect((await go(r.chats.list(r.project.path))).map((c) => c.id).sort()).toEqual(['r1', 'w1'])
    expect((await go(r.chats.get('w1'))).project?.path).toBe(r.project.path)
    // delete works for a worktree chat whose folder is gone
    await go(r.chats.remove('w1'))
    expect((await fail(r.chats.get('w1')))._tag).toBe('NotFound')
  })

  it('new chat in a live worktree is allowed; removed or unknown worktrees are not', async () => {
    const r = await setup()
    const live = join(r.dir, 'live-wt')
    mkdirSync(live)
    r.fake.worktrees.push({ repo: r.repo, path: live, branch: 'feat' })
    await go(r.chats.create({ text: 'x', cwd: live }))
    await go(r.projects.rememberWorktree(r.repo, join(r.dir, 'gone-wt'), 'old'))
    expect((await fail(r.chats.create({ text: 'x', cwd: join(r.dir, 'gone-wt') })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: 'x', cwd: join(r.dir, 'other') })))._tag).toBe('BadRequest')
    r.close()
  })

  it('rejects bucket chats, worktree chats, bad branches, worktree create cwd, running chats', async () => {
    const r = await setup()
    await go(r.projects.rememberWorktree(r.repo, '/gone/wt', 'old'))
    r.chatFile('b1', BASIC)
    r.chatFile('w1', BASIC, '/gone/wt')
    const file = r.chatFile('r1', BASIC, r.repo)
    expect((await fail(r.chats.moveToWorktree('b1', { branch: 'x' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.moveToWorktree('w1', { branch: 'x' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.moveToWorktree('r1', { branch: '' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.moveToWorktree('r1', { branch: 'bad..name' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.moveToWorktree('r1', { branch: 'main' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.create({ text: 'x', cwd: '/gone/wt' })))._tag).toBe('BadRequest')
    await go(r.chats.send('r1', body('hold')))
    const e = await fail(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    expect(e).toMatchObject({ _tag: 'Conflict', message: 'This chat is in use' })
    expect(existsSync(file)).toBe(true)
    r.close()
  })

  it('moves: forks into the worktree, trashes the old chat, copies the icon', async () => {
    const r = await setup()
    const file = r.chatFile('r1', BASIC, r.repo)
    r.raw.prepare('INSERT INTO chat_icon (session_id, icon) VALUES (?, ?)').run('r1', 'rocket')
    const { id } = await go(r.chats.moveToWorktree('r1', { branch: ' feat/x ' }))
    expect(existsSync(r.wt)).toBe(true)
    expect(existsSync(file)).toBe(false)
    expect(existsSync(join(r.trash, file.split('/').pop()!))).toBe(true)
    const list = await go(r.chats.list())
    expect(list.find((c) => c.id === id)).toMatchObject({
      cwd: r.wt,
      project: r.repo,
      branch: 'feat/x',
      icon: 'rocket',
    })
    expect(list.find((c) => c.id === 'r1')).toBeUndefined()
    const f = readFileSync(
      join(r.root, sessionDirName(r.wt), readdirSync(join(r.root, sessionDirName(r.wt)))[0]!),
      'utf8',
    )
    expect(JSON.parse(f.split('\n')[0]!)).toMatchObject({ cwd: r.wt, parentSession: file })
    expect(r.raw.prepare('SELECT 1 FROM session_seen WHERE session_id = ?').get(id)).toBeDefined()
    expect(r.raw.prepare('SELECT 1 FROM chat_icon WHERE session_id = ?').get('r1')).toBeUndefined()
    // a second chat can't reuse the folder for an unrelated branch
    r.chatFile('r2', BASIC, r.repo)
    r.fake.branches.add('other')
    expect((await fail(r.chats.moveToWorktree('r2', { branch: 'other' })))._tag).toBe('BadRequest')
  })

  it('retry after TrustRequired reuses the worktree', async () => {
    const r = await setup({ trust: { required: true } })
    r.chatFile('r1', BASIC, r.repo)
    expect((await fail(r.chats.moveToWorktree('r1', { branch: 'feat/x' })))._tag).toBe('TrustRequired')
    expect(existsSync(r.wt)).toBe(true)
    r.trustState.required = false
    const { id } = await go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    expect((await go(r.chats.get(id))).cwd).toBe(r.wt)
  })

  it('folder that is not the branch worktree → Conflict', async () => {
    const r = await setup()
    r.chatFile('r1', BASIC, r.repo)
    mkdirSync(r.wt, { recursive: true })
    expect(await fail(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))).toMatchObject({ _tag: 'Conflict' })
  })

  it('another chat cannot reuse a worktree made for a different chat', async () => {
    const r = await setup()
    r.chatFile('r1', BASIC, r.repo)
    r.chatFile('r2', BASIC, r.repo)
    await go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    expect(await fail(r.chats.moveToWorktree('r2', { branch: 'feat/x' }))).toMatchObject({
      _tag: 'BadRequest',
      message: 'Branch feat/x already exists',
    })
  })

  it('retry after a server restart reuses an unused recorded worktree', async () => {
    const r = await setup({ trust: { required: true } })
    r.chatFile('r1', BASIC, r.repo)
    expect((await fail(r.chats.moveToWorktree('r1', { branch: 'feat/x' })))._tag).toBe('TrustRequired')
    r.trustState.required = false
    const fresh = makeChats({
      db: r.db,
      sessions: r.sessions,
      pi: r.pi,
      projects: r.projects,
      agents: r.agents,
      chatsCwd: r.chatsCwd,
      dataDir: join(r.dir, 'data'),
      trashBin: r.trashBin,
      gitExec: r.fake.exec,
    })
    const { id } = await go(fresh.moveToWorktree('r1', { branch: 'feat/x' }))
    expect((await go(fresh.get(id))).cwd).toBe(r.wt)
    // a worktree that already has a session is not reusable
    r.chatFile('r2', BASIC, r.repo)
    const again = makeChats({
      db: r.db,
      sessions: r.sessions,
      pi: r.pi,
      projects: r.projects,
      agents: r.agents,
      chatsCwd: r.chatsCwd,
      dataDir: join(r.dir, 'data'),
      trashBin: r.trashBin,
      gitExec: r.fake.exec,
    })
    expect(await fail(again.moveToWorktree('r2', { branch: 'feat/x' }))).toMatchObject({ _tag: 'BadRequest' })
  })

  it('external delete is refused while the chat is moving; the move itself still trashes it', async () => {
    const r = await setup({
      spyPi: (pi) => ({
        ...pi,
        fork: async (a: any) => {
          await sleep(400)
          return pi.fork(a)
        },
      }),
    })
    const file = r.chatFile('r1', BASIC, r.repo)
    const mv = go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    await sleep(150)
    expect(await fail(r.chats.remove('r1', { external: true }))).toMatchObject({
      _tag: 'Conflict',
      message: 'This chat is moving',
    })
    await mv
    expect(existsSync(file)).toBe(false)
  })

  it('send/patch/answerUi are refused while the chat is moving', async () => {
    const r = await setup({
      spyPi: (pi) => ({
        ...pi,
        fork: async (a: any) => {
          await sleep(400)
          return pi.fork(a)
        },
      }),
    })
    r.chatFile('r1', BASIC, r.repo)
    const mv = go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    await sleep(150)
    expect(await fail(r.chats.send('r1', { text: 'hi', requestId: 'q1' }))).toMatchObject({
      _tag: 'Conflict',
      message: 'This chat is moving',
    })
    expect(await fail(r.chats.patch('r1', { provider: 'p', modelId: 'm' }))).toMatchObject({ _tag: 'Conflict' })
    expect(await fail(r.chats.answerUi('r1', { requestId: 'x' }))).toMatchObject({ _tag: 'Conflict' })
    await mv
  })
})

describe('Chats: closeWorktreeAt', () => {
  const setup = async () => {
    const r = rig()
    const repo = mkRepo(r.dir, r.fake)
    await go(r.projects.create({ path: repo, name: 'P' }))
    r.chatFile('r1', BASIC, repo)
    await go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    const wtChat = (await go(r.chats.list())).find((c) => c.branch)!
    await go(r.chats.remove(wtChat.id)) // leaves the worktree without chats
    r.fake.on('merge-base', {})
    r.fake.on('reflog', { out: 'a\nb\n' })
    const mutating = () => r.fake.keys().filter((k) => /^(worktree remove|branch )/.test(k))
    return { ...r, repo, wt: wtChat.cwd, mutating }
  }

  it('400 for unknown cwd, non-string, repo cwd and missing folder', async () => {
    const r = await setup()
    expect(await fail(r.chats.closeWorktreeAt('/nope', false))).toMatchObject({ _tag: 'BadRequest' })
    expect(await fail(r.chats.closeWorktreeAt(undefined, false))).toMatchObject({ _tag: 'BadRequest' })
    expect(await fail(r.chats.closeWorktreeAt(r.repo, false))).toMatchObject({
      _tag: 'BadRequest',
      message: 'Only worktrees can be closed',
    })
    rmSync(r.wt, { recursive: true })
    expect(await fail(r.chats.closeWorktreeAt(r.wt, false))).toMatchObject({ _tag: 'BadRequest' })
  })

  it('409 when a chat is in the worktree', async () => {
    const r = await setup()
    r.chatFile('w2', BASIC, r.wt)
    expect(await fail(r.chats.closeWorktreeAt(r.wt, true))).toMatchObject({ _tag: 'Conflict' })
    expect(r.mutating()).toEqual([])
  })

  it('unmerged without discard → 400, no write calls', async () => {
    const r = await setup()
    r.fake.on('merge-base', { ok: false })
    expect(await fail(r.chats.closeWorktreeAt(r.wt, false))).toMatchObject({ _tag: 'BadRequest' })
    expect(r.mutating()).toEqual([])
  })

  it('stale branch → 400, no write calls', async () => {
    const r = await setup()
    r.fake.worktrees.forEach((w) => {
      if (w.path === r.wt) w.branch = 'other'
    })
    expect(await fail(r.chats.closeWorktreeAt(r.wt, true))).toMatchObject({
      _tag: 'BadRequest',
      message: 'The worktree changed; try again',
    })
    expect(r.mutating()).toEqual([])
  })

  it('discard force-removes and branch -D', async () => {
    const r = await setup()
    r.fake.on('merge-base', { ok: false })
    expect(await go(r.chats.closeWorktreeAt(r.wt, true))).toEqual({})
    expect(r.mutating()).toEqual([`worktree remove --force ${r.wt}`, 'branch -D -- feat/x'])
  })

  it('detached + discard: removes the worktree, no branch call', async () => {
    const r = rig()
    const repo = mkRepo(r.dir, r.fake)
    const wt = join(r.dir, 'detached-wt')
    mkdirSync(wt)
    r.fake.worktrees.push({ repo, path: wt, branch: DETACHED })
    await go(r.projects.create({ path: repo, name: 'P' }))
    r.fake.on('rev-list', { out: '0\n' })
    expect(await go(r.chats.closeWorktreeAt(wt, true))).toEqual({})
    const w = r.fake.keys().filter((k) => /^(worktree remove|branch )/.test(k))
    expect(w).toEqual([`worktree remove --force ${wt}`])
  })
})

describe('Chats: switchBranch', () => {
  const setup = async () => {
    const r = rig()
    const repo = mkRepo(r.dir, r.fake)
    await go(r.projects.create({ path: repo, name: 'P' }))
    r.fake.on('for-each-ref', { out: 'main\0*\0\nfeat\0 \0\n' })
    r.fake.on('diff HEAD', {})
    r.fake.on('ls-files', {})
    r.fake.on('switch', {})
    const switched = () => r.fake.keys().filter((k) => k.startsWith('switch '))
    const lists = () => r.fake.keys().filter((k) => k.startsWith('worktree list')).length
    return { ...r, repo, switched, lists }
  }

  it('400 for an unknown folder and a worktree', async () => {
    const r = await setup()
    const wt = join(r.dir, 'live-wt')
    mkdirSync(wt)
    r.fake.worktrees.push({ repo: r.repo, path: wt, branch: 'feat' })
    for (const cwd of ['/nope', undefined, wt])
      expect(await fail(r.chats.switchBranch(cwd, 'feat'))).toMatchObject({ _tag: 'BadRequest' })
    expect(r.switched()).toEqual([])
  })

  it('409 while a chat in the folder runs; no switch call', async () => {
    const r = await setup()
    r.chatFile('r1', BASIC, r.repo)
    await go(r.chats.send('r1', body('hold')))
    expect(await fail(r.chats.switchBranch(r.repo, 'feat'))).toMatchObject({
      _tag: 'Conflict',
      message: 'A chat in this folder is in use',
    })
    expect(r.switched()).toEqual([])
    await r.close()
  })

  it('409 while a chat in the folder waits for input; no switch call', async () => {
    const r = await setup()
    const file = r.chatFile('r1', BASIC, r.repo)
    await Effect.runPromise(r.chats.send('r1', body('dialog')))
    await until(() => !!r.pi.live(file).dialogs.length)
    expect((await go(r.chats.list())).find((c) => c.id === 'r1')!.status).toBe('blocked')
    expect(await fail(r.chats.switchBranch(r.repo, 'feat'))).toMatchObject({
      _tag: 'Conflict',
      message: 'A chat in this folder is in use',
    })
    expect(r.switched()).toEqual([])
    await r.close()
  })

  it('an idle chat permits the switch; the cache is cleared after success and failure', async () => {
    const r = await setup()
    r.chatFile('r1', BASIC, r.repo)
    for (const [answer, result] of [
      [{}, { ok: true }],
      [{ ok: false, err: 'hook failed' }, { message: 'hook failed' }],
    ] as const) {
      r.fake.on('switch', answer)
      await go(r.projects.cwds())
      const before = r.lists()
      expect(await go(r.chats.switchBranch(r.repo, 'feat').pipe(Effect.catch(Effect.succeed)))).toMatchObject(result)
      expect(r.lists()).toBe(before)
      await go(r.projects.cwds())
      expect(r.lists()).toBe(before + 1)
    }
    expect(r.switched()).toHaveLength(2)
  })
})

describe('Chats: close worktree', () => {
  const setup = async () => {
    const r = rig()
    const repo = mkRepo(r.dir, r.fake)
    await go(r.projects.create({ path: repo, name: 'P' }))
    r.chatFile('r1', BASIC, repo)
    await go(r.chats.moveToWorktree('r1', { branch: 'feat/x' }))
    const wtChat = (await go(r.chats.list())).find((c) => c.branch)!
    const wt = wtChat.cwd
    r.fake.on('merge-base', {})
    r.fake.on('reflog', { out: 'a\nb\n' })
    const mutating = () => r.fake.keys().filter((k) => /^(worktree remove|branch )/.test(k))
    const before = r.fake.calls.length
    return { ...r, repo, wt, wtChat, mutating, before, gitSince: () => r.fake.keys().slice(before) }
  }

  it('rejects repo and bucket chats', async () => {
    const r = await setup()
    r.chatFile('b1', BASIC)
    r.chatFile('r2', BASIC, r.repo)
    expect(await fail(r.chats.closeWorktree('b1'))).toMatchObject({
      _tag: 'BadRequest',
      message: 'Only worktree chats can be closed',
    })
    expect(await fail(r.chats.closeWorktree('r2'))).toMatchObject({
      _tag: 'BadRequest',
      message: 'Only worktree chats can be closed',
    })
  })

  it('not merged → 400, nothing removed, chat untouched', async () => {
    const r = await setup()
    r.fake.on('merge-base', { ok: false })
    expect(await fail(r.chats.closeWorktree(r.wtChat.id))).toMatchObject({
      _tag: 'BadRequest',
      message: 'Branch feat/x is not merged',
    })
    expect(r.mutating()).toEqual([])
    expect((await go(r.chats.get(r.wtChat.id))).cwd).toBe(r.wt)
  })

  it('discard: skips the merged check, force-removes and branch -D, forks into the repo', async () => {
    const r = await setup()
    r.fake.on('merge-base', { ok: false })
    const out = await go(r.chats.closeWorktree(r.wtChat.id, true))
    expect(out.branchKept).toBeUndefined()
    expect(r.mutating()).toEqual([`worktree remove --force ${r.wt}`, 'branch -D -- feat/x'])
    expect((await go(r.chats.get(out.id))).cwd).toBe(r.repo)
  })

  it('discard still refuses while another chat is in the worktree', async () => {
    const r = await setup()
    r.chatFile('w2', BASIC, r.wt)
    expect(await fail(r.chats.closeWorktree(r.wtChat.id, true))).toMatchObject({ _tag: 'Conflict' })
    expect(r.mutating()).toEqual([])
    r.close()
  })

  it('happy path: remove then branch -d, forks into the repo, trashes the old chat, copies the icon', async () => {
    const r = await setup()
    r.raw.prepare('INSERT INTO chat_icon (session_id, icon) VALUES (?, ?)').run(r.wtChat.id, 'rocket')
    const out = await go(r.chats.closeWorktree(r.wtChat.id))
    expect(out.branchKept).toBeUndefined()
    expect(r.mutating()).toEqual([`worktree remove ${r.wt}`, 'branch -d -- feat/x'])
    expect(r.fake.keys().some((k) => /--force|-D/.test(k))).toBe(false)
    const list = await go(r.chats.list())
    expect(list.find((c) => c.id === out.id)).toMatchObject({ cwd: r.repo, icon: 'rocket' })
    expect(list.find((c) => c.id === r.wtChat.id)).toBeUndefined()
  })

  it('worktree remove fails → 400 with git text, no branch call, chat intact', async () => {
    const r = await setup()
    r.fake.on('worktree remove', { ok: false, err: 'fatal: contains modified files' })
    expect(await fail(r.chats.closeWorktree(r.wtChat.id))).toMatchObject({
      _tag: 'BadRequest',
      message: 'fatal: contains modified files',
    })
    expect(r.mutating().filter((k) => k.startsWith('branch'))).toEqual([])
    expect((await go(r.chats.get(r.wtChat.id))).cwd).toBe(r.wt)
  })

  it('branch -d fails → success with branchKept', async () => {
    const r = await setup()
    r.fake.on('branch -d', { ok: false, err: 'error: not fully merged' })
    const out = await go(r.chats.closeWorktree(r.wtChat.id))
    expect(out.branchKept).toBe('error: not fully merged')
    expect((await go(r.chats.get(out.id))).cwd).toBe(r.repo)
  })

  it('missing worktree → no git calls, fork still works', async () => {
    const r = await setup()
    rmSync(r.wt, { recursive: true })
    const out = await go(r.chats.closeWorktree(r.wtChat.id))
    expect(r.gitSince().filter((k) => !k.startsWith('rev-parse --show-toplevel'))).toEqual([])
    expect((await go(r.chats.get(out.id))).cwd).toBe(r.repo)
  })

  it('running chat → 409, no git calls', async () => {
    const r = await setup()
    await go(r.chats.send(r.wtChat.id, body('hold')))
    expect(await fail(r.chats.closeWorktree(r.wtChat.id))).toMatchObject({ _tag: 'Conflict' })
    expect(r.mutating()).toEqual([])
    r.close()
  })

  it('another (idle) chat in the same worktree → 409, nothing removed', async () => {
    const r = await setup()
    r.chatFile('w2', BASIC, r.wt)
    expect(await fail(r.chats.closeWorktree(r.wtChat.id))).toMatchObject({
      _tag: 'Conflict',
      message: 'Move or delete the other chats in this worktree first',
    })
    expect(r.mutating()).toEqual([])
    r.close()
  })

  it('another pooled chat in the same worktree → 409', async () => {
    const r = await setup()
    r.chatFile('w2', BASIC, r.wt)
    await go(r.chats.send('w2', body('hold')))
    expect(await fail(r.chats.closeWorktree(r.wtChat.id))).toMatchObject({ _tag: 'Conflict' })
    expect(r.mutating()).toEqual([])
    r.close()
  })

  describe('trash all', () => {
    const rows = (r: Awaited<ReturnType<typeof setup>>, id: string) =>
      r.raw.prepare('SELECT 1 FROM chat_icon WHERE session_id = ?').all(id).length +
      r.raw.prepare('SELECT 1 FROM chat_active WHERE session_id = ?').all(id).length
    const ids = async (r: Awaited<ReturnType<typeof setup>>) => (await go(r.chats.list())).map((c) => c.id)

    it('removes the worktree and branch, trashes every chat and its rows', async () => {
      const r = await setup()
      r.chatFile('w2', BASIC, r.wt)
      for (const id of [r.wtChat.id, 'w2']) {
        r.raw.prepare('INSERT INTO chat_icon (session_id, icon) VALUES (?, ?)').run(id, 'rocket')
        r.raw.prepare('INSERT INTO chat_active (session_id, at) VALUES (?, ?)').run(id, 1)
      }
      const out = await go(r.chats.closeWorktree(r.wtChat.id, false, true))
      expect(out.trashed.sort()).toEqual([r.wtChat.id, 'w2'].sort())
      expect('branchKept' in out).toBe(false)
      expect(r.mutating()).toEqual([`worktree remove ${r.wt}`, 'branch -d -- feat/x'])
      const left = await ids(r)
      expect(left).not.toContain(r.wtChat.id)
      expect(left).not.toContain('w2')
      expect(rows(r, r.wtChat.id) + rows(r, 'w2')).toBe(0)
    })

    it('a running chat → 409, nothing touched', async () => {
      const r = await setup()
      r.chatFile('w2', BASIC, r.wt)
      await go(r.chats.send('w2', body('hold')))
      expect(await fail(r.chats.closeWorktree(r.wtChat.id, false, true))).toMatchObject({ _tag: 'Conflict' })
      expect(r.mutating()).toEqual([])
      expect(await ids(r)).toEqual(expect.arrayContaining([r.wtChat.id, 'w2']))
      r.close()
    })

    it('not merged → 400; discard forces and uses -D', async () => {
      const r = await setup()
      r.chatFile('w2', BASIC, r.wt)
      r.fake.on('merge-base', { ok: false })
      expect(await fail(r.chats.closeWorktree(r.wtChat.id, false, true))).toMatchObject({ _tag: 'BadRequest' })
      expect(r.mutating()).toEqual([])
      expect(await ids(r)).toEqual(expect.arrayContaining([r.wtChat.id, 'w2']))
      const out = await go(r.chats.closeWorktree(r.wtChat.id, true, true))
      expect(out.trashed).toHaveLength(2)
      expect(r.mutating()).toEqual([`worktree remove --force ${r.wt}`, 'branch -D -- feat/x'])
    })

    it('worktree remove fails → 400 with git text, no branch call, chats intact', async () => {
      const r = await setup()
      r.chatFile('w2', BASIC, r.wt)
      r.fake.on('worktree remove', { ok: false, err: 'fatal: contains modified files' })
      expect(await fail(r.chats.closeWorktree(r.wtChat.id, false, true))).toMatchObject({
        _tag: 'BadRequest',
        message: 'fatal: contains modified files',
      })
      expect(r.mutating().filter((k) => k.startsWith('branch'))).toEqual([])
      expect(await ids(r)).toEqual(expect.arrayContaining([r.wtChat.id, 'w2']))
    })

    it('missing folder → 400, no git calls', async () => {
      const r = await setup()
      rmSync(r.wt, { recursive: true })
      expect(await fail(r.chats.closeWorktree(r.wtChat.id, false, true))).toMatchObject({
        _tag: 'BadRequest',
        message: 'The worktree folder is gone',
      })
      expect(r.gitSince().filter((k) => !k.startsWith('rev-parse --show-toplevel'))).toEqual([])
    })

    it('a chat mid-move → 409', async () => {
      const r = await setup()
      r.chatFile('w2', BASIC, r.wt)
      const moving = Effect.runPromise(r.chats.moveTo('w2', { cwd: r.repo })).catch(() => undefined)
      expect(await fail(r.chats.closeWorktree(r.wtChat.id, false, true))).toMatchObject({
        _tag: 'Conflict',
        message: 'This chat is moving',
      })
      await moving
      expect(r.mutating()).toEqual([])
    })
  })
})

describe('Chats: context', () => {
  const diag = (u: number) => ({
    diagnostics: [
      {
        type: 'claude-code.rate-limit',
        details: { unifiedWindows: { five_hour: { utilization: u, resetsAt: 1000 } } },
      },
    ],
  })
  const withLimit = (at: string, u: number) =>
    line({
      type: 'message',
      id: 'a1',
      parentId: 'u1',
      timestamp: at,
      message: { role: 'assistant', content: [], stopReason: 'stop', usage: { totalTokens: 1234 }, ...diag(u) },
    })

  it('detail has context tokens and autoCompact from settings', async () => {
    const r = rig()
    r.chatFile(ID, user('u1', null, 'hi') + withLimit('2026-01-01T10:00:02.000Z', 0.1))
    expect((await Effect.runPromise(r.chats.get(ID))).context).toEqual({ tokens: 1234, autoCompact: true })
    writeFileSync(join(r.dir, 'settings.json'), JSON.stringify({ compaction: { enabled: false } }))
    expect((await Effect.runPromise(r.chats.get(ID))).context.autoCompact).toBe(false)
    await r.close()
  })
})

describe('Chats: edit, suggest, move, active, project folders', () => {
  const listed = async (r: ReturnType<typeof rig>) =>
    Object.fromEntries((await go(r.chats.list())).map((c) => [c.id, c]))
  const cmds = (r: ReturnType<typeof rig>, type: string) =>
    r.piLogs().filter((l) => l.kind === 'cmd' && l.type === type)
  const drop = async (r: ReturnType<typeof rig>, id: string, file: string) => {
    await go(r.chats.abort(id))
    await r.pi.release(file)
    await until(() => !r.pi.has(file))
  }

  it('edit: rename sends set_session_name; icon-only spawns nothing; validation; icon null deletes', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    expect((await fail(r.chats.edit(ID, { name: '   ' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.edit(ID, { name: 'x'.repeat(201) })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.edit(ID, { icon: 'not-an-icon' })))._tag).toBe('BadRequest')
    expect((await fail(r.chats.edit(ID, {})))._tag).toBe('BadRequest')
    await go(r.chats.edit(ID, { icon: 'rocket' }))
    expect(r.piLogs()).toEqual([])
    expect((await listed(r))[ID].icon).toBe('rocket')
    await go(r.chats.edit(ID, { icon: null }))
    expect(r.raw.prepare('SELECT 1 FROM chat_icon WHERE session_id = ?').get(ID)).toBeUndefined()
    await go(r.chats.edit(ID, { name: '  New name ' }))
    expect(cmds(r, 'set_session_name')).toMatchObject([{ name: 'New name' }])
    await r.close()
  })

  it('edit: a rename needing trust → TrustRequired', async () => {
    const r = rig({ trust: { required: true } })
    r.chatFile(ID, BASIC)
    expect((await fail(r.chats.edit(ID, { name: 'n' })))._tag).toBe('TrustRequired')
  })

  it('suggest: parsed title/icon, writes nothing, no RPC process; no message → 400', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    const size = statSync(file).size
    expect(await go(r.chats.suggest(ID))).toEqual({ title: 'Fake Title', icon: 'rocket' })
    expect(statSync(file).size).toBe(size)
    expect(r.raw.prepare('SELECT 1 FROM chat_icon').get()).toBeUndefined()
    expect(
      r.piLogs().filter((l) => l.kind === 'cmd' && l.type !== 'get_state' && l.type !== 'get_available_models'),
    ).toEqual([]) // only the models lookup ran
    r.chatFile('empty', '')
    expect(await fail(r.chats.suggest('empty'))).toMatchObject({
      _tag: 'BadRequest',
      message: 'This chat has no message yet',
    })
    await r.close()
  })

  it('pending multi-line chat shows its first line', async () => {
    const r = rig()
    const { id } = await go(r.chats.create({ text: '\n\n  first line  \nsecond' }))
    expect((await listed(r))[id!].title).toBe('first line')
    await r.close()
  })

  it('project folder: create tags project, ?project= lists it, detail has project; hidden after project delete', async () => {
    const r = rig()
    const p = await go(r.projects.create({ path: r.other, name: 'P' }))
    const { id } = await go(r.chats.create({ text: 'hi', cwd: p.path }))
    expect(r.piLogs().find((l) => l.kind === 'start').cwd).toBe(p.path)
    expect((await listed(r))[id!]).toMatchObject({ project: p.path, cwd: p.path })
    expect((await go(r.chats.list(p.path))).map((c) => c.id)).toEqual([id])
    expect((await fail(r.chats.list('/nope')))._tag).toBe('NotFound')
    expect((await go(r.chats.get(id!))).project).toEqual({ path: p.path, name: 'P', icon: null, git: false })
    await go(r.projects.remove(p.path))
    expect((await listed(r))[id!]).toBeUndefined()
    await r.close()
  })

  it('move: bucket → project folder → bucket keeps name, icon, seen, active; old chat trashed', async () => {
    const r = rig()
    const p = await go(r.projects.create({ path: r.other, name: 'P' }))
    const file = r.chatFile(
      ID,
      BASIC +
        line({ type: 'session_info', id: 'n1', parentId: 'a1', timestamp: '2026-01-01T10:00:03.000Z', name: 'mine' }),
    )
    r.raw.prepare('INSERT INTO chat_icon (session_id, icon) VALUES (?, ?)').run(ID, 'rocket')
    r.raw.prepare('INSERT INTO chat_active (session_id, at) VALUES (?, 5)').run(ID)
    await go(r.chats.seen(ID))
    const { id } = await go(r.chats.moveTo(ID, { cwd: p.path }))
    expect(existsSync(file)).toBe(false)
    expect(existsSync(join(r.trash, file.split('/').pop()!))).toBe(true)
    expect((await listed(r))[id]).toMatchObject({
      title: 'mine',
      cwd: p.path,
      project: p.path,
      icon: 'rocket',
      active: true,
    })
    expect(r.raw.prepare('SELECT 1 FROM session_seen WHERE session_id = ?').get(id)).toBeDefined()
    expect(r.raw.prepare('SELECT 1 FROM chat_active WHERE session_id = ?').get(ID)).toBeUndefined()
    const header = JSON.parse(readFileSync(await go(r.sessions.find(p.path, id)), 'utf8').split('\n')[0])
    expect(header).toMatchObject({ cwd: p.path, parentSession: file })
    const back = await go(r.chats.moveTo(id, { cwd: r.chatsCwd }))
    expect((await listed(r))[back.id].cwd).toBe(r.chatsCwd)
    await r.close()
  })

  it('move to a project and back; same / worktree / unknown / relative cwd → 400', async () => {
    const r = rig()
    await go(r.projects.create({ path: r.other, name: 'P' }))
    r.chatFile(ID, BASIC)
    for (const cwd of [r.chatsCwd, join(r.dir, 'nowhere'), 'rel'])
      expect((await fail(r.chats.moveTo(ID, { cwd })))._tag).toBe('BadRequest')
    await go(r.projects.rememberWorktree(r.other, join(r.dir, 'wt'), 'b'))
    expect((await fail(r.chats.moveTo(ID, { cwd: join(r.dir, 'wt') })))._tag).toBe('BadRequest')
    const { id } = await go(r.chats.moveTo(ID, { cwd: r.other }))
    expect((await listed(r))[id]).toMatchObject({ cwd: r.other, project: r.other })
    const back = await go(r.chats.moveTo(id, { cwd: r.chatsCwd }))
    expect((await listed(r))[back.id].cwd).toBe(r.chatsCwd)
    await r.close()
  })

  it('move: running chat → 409; send/edit refused while moving', async () => {
    const r = rig({
      spyPi: (pi) => ({
        ...pi,
        fork: async (a: any) => {
          await sleep(300)
          return pi.fork(a)
        },
      }),
    })
    const p = await go(r.projects.create({ path: r.other, name: 'P' }))
    const f2 = r.chatFile('c2', BASIC)
    r.chatFile(ID, BASIC)
    await go(r.chats.send('c2', body('hold')))
    expect((await fail(r.chats.moveTo('c2', { cwd: p.path })))._tag).toBe('Conflict')
    const mv = go(r.chats.moveTo(ID, { cwd: p.path }))
    await sleep(100)
    expect(await fail(r.chats.send(ID, body('x')))).toMatchObject({ _tag: 'Conflict', message: 'This chat is moving' })
    expect(await fail(r.chats.edit(ID, { name: 'n' }))).toMatchObject({ _tag: 'Conflict' })
    await mv
    await drop(r, 'c2', f2)
    await r.close()
  })

  it('active: create/send mark, list tags, close clears, delete clears', async () => {
    const r = rig()
    const file = r.chatFile(ID, BASIC)
    expect((await listed(r))[ID].active).toBeUndefined()
    await go(r.chats.send(ID, body('hi')))
    expect((await listed(r))[ID].active).toBe(true)
    const { id } = await go(r.chats.create({ text: 'new' }))
    expect((await listed(r))[id!].active).toBe(true)
    await go(r.chats.close(ID))
    expect((await listed(r))[ID].active).toBeUndefined()
    expect((await fail(r.chats.close('nope')))._tag).toBe('NotFound')
    await go(r.chats.send(ID, body('again')))
    expect((await listed(r))[ID].active).toBe(true)
    await drop(r, ID, file)
    await go(r.chats.remove(ID))
    expect(r.raw.prepare('SELECT 1 FROM chat_active WHERE session_id = ?').get(ID)).toBeUndefined()
    await r.close()
  })

  it('activate: re-adds a closed chat on top, keeps its place when active, unknown → NotFound', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    const at = (id: string) => (r.raw.prepare('SELECT at FROM chat_active WHERE session_id = ?').get(id) as any)?.at
    r.raw.prepare('INSERT INTO chat_active (session_id, at) VALUES (?, 100), (?, 200)').run('x', 'y')
    await go(r.chats.activate(ID))
    const t = at(ID)
    expect(t).toBeGreaterThan(200)
    expect((await go(r.chats.list())).find((c) => c.id === ID)).toMatchObject({ active: true })
    await go(r.chats.activate(ID))
    expect(at(ID)).toBe(t)
    expect(await fail(r.chats.activate('nope'))).toMatchObject({ _tag: 'NotFound' })
    await r.close()
  })

  it('order: send keeps place, close + resend goes top, reorder is manual and keeps slots', async () => {
    const r = rig()
    r.chatFile(ID, BASIC)
    const at = (id: string) => (r.raw.prepare('SELECT at FROM chat_active WHERE session_id = ?').get(id) as any)?.at
    r.raw.prepare('INSERT INTO chat_active (session_id, at) VALUES (?, 100), (?, 200)').run('x', 'y')
    await go(r.chats.send(ID, body('hi')))
    const t = at(ID)
    expect(t).toBeGreaterThan(200)
    await go(r.chats.send(ID, body('again')))
    expect(at(ID)).toBe(t)
    expect((await go(r.chats.list())).filter((c) => c.active).map((c) => c.id)).toEqual([ID])
    await go(r.chats.close(ID))
    await go(r.chats.send(ID, body('back')))
    expect(at(ID)).toBeGreaterThanOrEqual(t)
    await go(r.chats.reorder(['y', 'nope', 'x', ID]))
    expect(at('y')).toBeGreaterThan(at('x'))
    expect(at('x')).toBeGreaterThan(at(ID))
    r.raw.prepare('UPDATE chat_active SET at = 5').run()
    await go(r.chats.reorder([ID, 'x', 'y']))
    expect([ID, 'x', 'y'].map(at)).toEqual([5, 4, 3])
    expect((await fail(r.chats.reorder('x')))._tag).toBe('BadRequest')
    await r.close()
  })

  it('migrate twice is safe with chat_active', () => {
    const raw = new DatabaseSync(':memory:')
    migrate(raw)
    migrate(raw)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM chat_active').get()).toEqual({ n: 0 })
  })
})

describe('Chats: git project process', () => {
  const starts = (r: ReturnType<typeof rig>) => r.piLogs().filter((l) => l.kind === 'start').length
  const settle = async (r: ReturnType<typeof rig>, file: string) => {
    await until(() => r.pi.live(file).status === 'idle')
    await sleep(100)
  }

  it('piano writes no AGENTS.md into a project; a worktree or AGENTS.md change never restarts an idle process', async () => {
    const r = rig()
    const repo = mkRepo(r.dir, r.fake)
    await go(r.projects.create({ path: repo }))
    const file = r.chatFile(ID, BASIC, repo)
    await go(r.chats.send(ID, body('one')))
    await settle(r, file)
    writeFileSync(join(repo, 'AGENTS.md'), 'mine\n')
    r.fake.worktrees.push({ repo, path: join(r.dir, 'wt'), branch: 'feat' })
    mkdirSync(join(r.dir, 'wt'))
    await go(r.chats.send(ID, body('next')))
    await settle(r, file)
    expect(starts(r)).toBe(1)
    expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toBe('mine\n')
    await go(r.cfg.instructions.put('global rules')) // stale pi config: an idle project process is released too
    await go(r.chats.send(ID, body('again')))
    await settle(r, file)
    expect(starts(r)).toBe(2)
    await r.close()
  })
})

describe('Chats: agents', () => {
  const starts = (r: ReturnType<typeof rig>) => r.piLogs().filter((l) => l.kind === 'start').length
  const setup = async () => {
    const r = rig()
    const dir = join(r.dir, 'ag')
    mkdirSync(dir)
    const a = await go(r.agents.create({ name: 'ops', description: 'Ops', cwd: dir }))
    return { ...r, a, dir }
  }

  it('list/get tag agent chats and chats-folder chats; leftovers of deleted projects/agents are hidden', async () => {
    const s = await setup()
    s.chatFile('a1', BASIC, s.a.folder)
    s.chatFile('g1', BASIC)
    const left = join(s.dir, '..', 'data', 'projects', 'gone')
    mkdirSync(left, { recursive: true })
    s.chatFile('l1', BASIC, left)
    const l = await go(s.chats.list())
    const byId = Object.fromEntries(l.map((c) => [c.id, c.agent]))
    expect(byId).toEqual({ a1: s.a.id, g1: 'general' })
    expect((await go(s.chats.get('a1'))).agent).toBe(s.a.id)
    expect((await go(s.chats.get('g1'))).agent).toBe('general')
    expect((await fail(s.chats.get('l1')))._tag).toBe('NotFound')
    await go(s.agents.remove(s.a.id))
    await go(s.agents.remove('general'))
    expect(await go(s.chats.list())).toEqual([])
    await s.close()
  })

  it('create in an agent folder is accepted; an outside folder is 400', async () => {
    const s = await setup()
    const { id } = await go(s.chats.create({ text: 'hi', cwd: s.a.folder }))
    expect(s.piLogs().find((l) => l.kind === 'start').cwd).toBe(s.a.folder)
    expect((await go(s.chats.get(id))).agent).toBe(s.a.id)
    expect((await fail(s.chats.create({ text: 'hi', cwd: s.other })))._tag).toBe('BadRequest')
    await s.close()
  })

  it('move into an agent folder forks there; an outside folder is 400', async () => {
    const s = await setup()
    s.chatFile('m1', BASIC)
    expect((await fail(s.chats.moveTo('m1', { cwd: s.other })))._tag).toBe('BadRequest')
    const { id } = await go(s.chats.moveTo('m1', { cwd: s.a.folder }))
    expect(s.piLogs().find((l) => l.kind === 'start' && l.argv.includes('--fork')).cwd).toBe(s.a.folder)
    expect((await go(s.chats.get(id))).cwd).toBe(s.a.folder)
    await s.close()
  })

  it('an idle process is released when the agent AGENTS.md changed; untouched → kept; never written by piano', async () => {
    const s = await setup()
    const md = join(s.a.folder, 'AGENTS.md')
    const file = s.chatFile(ID, BASIC, s.a.folder)
    const settle = async () => {
      await until(() => s.pi.live(file).status === 'idle')
      await sleep(100)
    }
    await go(s.chats.send(ID, body('one')))
    await settle()
    expect(existsSync(md)).toBe(false) // read-only
    await go(s.chats.send(ID, body('two')))
    await settle()
    expect(starts(s)).toBe(1)
    writeFileSync(md, 'new rules\n')
    await go(s.chats.send(ID, body('three')))
    await settle()
    expect(starts(s)).toBe(2)
    expect(readFileSync(md, 'utf8')).toBe('new rules\n')
    await s.close()
  })
})

describe('Chats: agent file config', () => {
  const starts = (r: ReturnType<typeof rig>) => r.piLogs().filter((l) => l.kind === 'start')
  const settle = async (r: ReturnType<typeof rig>, file: string) => {
    await until(() => r.pi.live(file).status === 'idle')
    await sleep(100)
  }
  const mk = async (extra: object = {}) => {
    const r = rig()
    const dir = join(r.dir, 'ag')
    mkdirSync(dir)
    const a = await go(r.agents.create({ name: 'ops', description: 'Ops', cwd: dir, instructions: 'Be ops', ...extra }))
    return { ...r, a, file: r.chatFile(ID, BASIC, a.folder) }
  }

  it("spawn never gets --append-system-prompt; --tools with piano's five; nothing without them", async () => {
    const s = await mk({ tools: ['read', 'bash'] })
    await go(s.chats.send(ID, body('one')))
    await settle(s, s.file)
    const argv = starts(s)[0].argv as string[]
    expect(argv).not.toContain('--append-system-prompt')
    expect(readFileSync(join(s.a.folder, 'AGENTS.md'), 'utf8')).toBe('Be ops')
    expect(argv[argv.indexOf('--tools') + 1]).toBe('read,bash,new_chat,send_chat,list_targets,list_chats,questionnaire')
    await s.close()
    const t = rig()
    const dir = join(t.dir, 'x')
    mkdirSync(dir)
    await go(t.agents.create({ name: 'plain', description: 'p', cwd: dir }))
    const f = t.chatFile('c2', BASIC, dir)
    await go(t.chats.send('c2', body('hi')))
    await settle(t, f)
    const a2 = starts(t)[0].argv as string[]
    expect(a2).not.toContain('--tools')
    expect(a2).not.toContain('--append-system-prompt')
    await t.close()
  })

  it('an idle process is released after a config generation bump or an AGENTS.md edit; a project process is released on a generation bump only', async () => {
    const s = await mk()
    await go(s.chats.send(ID, body('one')))
    await settle(s, s.file)
    await go(s.chats.send(ID, body('two')))
    await settle(s, s.file)
    expect(starts(s)).toHaveLength(1)
    await go(s.cfg.instructions.put('global rules'))
    await go(s.chats.send(ID, body('three')))
    await settle(s, s.file)
    expect(starts(s)).toHaveLength(2)
    writeFileSync(join(s.a.folder, 'AGENTS.md'), 'Changed')
    await go(s.chats.send(ID, body('four')))
    await settle(s, s.file)
    expect(starts(s)).toHaveLength(3)
    await s.close()
  })
})

describe('Chats: new_chat tool', () => {
  const rigN = async (json: string) => {
    const r = rig({ newChat: true })
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body(`newchat:${json}`)))
    const file = readdirFile(r)
    const replies = () =>
      r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'extension_ui_response' && l.id === 'nc1')
    await until(() => replies().length > 0)
    return { ...r, file, answer: () => JSON.parse(replies()[0].value) }
  }

  it('creates the chat at once: pi gets {id}, chat listed, no dialog', async () => {
    const r = await rigN(JSON.stringify({ target: 'agent:general', prompt: 'hello there' }))
    const { id } = r.answer()
    expect(id).toEqual(expect.any(String))
    expect((await Effect.runPromise(r.chats.list())).some((c) => c.id === id)).toBe(true)
    expect(r.pi.live(r.file).dialogs).toEqual([])
    await r.close()
  })

  it.each([
    ['not json', 'not valid JSON'],
    [JSON.stringify({ target: 'nope', prompt: 'x' }), 'Unknown target'],
    [JSON.stringify({ target: 'agent:general', prompt: '  ' }), 'prompt is empty'],
  ])('bad request %s → {error, targets}, no chat', async (json, msg) => {
    const r = await rigN(json)
    expect(r.answer()).toMatchObject({ error: expect.stringContaining(msg), targets: [{ id: 'agent:general' }] })
    expect(await Effect.runPromise(r.chats.list())).toHaveLength(1)
    expect(r.pi.live(r.file).dialogs).toEqual([])
    await r.close()
  })

  it('trust required → error reply, no chat', async () => {
    const r = rig({ newChat: true })
    r.chatFile(ID, BASIC)
    await Effect.runPromise(r.chats.send(ID, body('hi')))
    await until(() => r.pi.live(readdirFile(r)).status === 'idle' && r.pi.has(readdirFile(r)))
    r.trustState.required = true // the caller's process is pooled already; only the new chat would need a spawn
    await Effect.runPromise(
      r.chats.send(ID, body(`newchat:${JSON.stringify({ target: 'agent:general', prompt: 'go' })}`)),
    ).catch(() => {})
    const file = readdirFile(r)
    const replies = () =>
      r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'extension_ui_response' && l.id === 'nc1')
    await until(() => replies().length > 0)
    expect(JSON.parse(replies()[0].value)).toMatchObject({
      error: expect.stringContaining('trust decision'),
      targets: [{ id: 'agent:general' }],
    })
    expect(await Effect.runPromise(r.chats.list())).toHaveLength(1)
    expect(r.pi.live(file).dialogs).toEqual([])
    await r.close()
  })

  it('hop cap: the hop carries parent → child across distinct chats; the 11th new_chat errors', async () => {
    const r = rig({ newChat: true, env: { FAKE_PI_UNIQUE_SID: '1' } })
    r.chatFile(ID, BASIC)
    // each prompt starts with a plain line, so the prefix title never contains the `newchat:` marker
    const nest = (n: number): string =>
      n === 0 ? 'end' : `newchat:${JSON.stringify({ target: 'agent:general', prompt: `x\n${nest(n - 1)}` })}`
    await Effect.runPromise(r.chats.send(ID, body(nest(12))))
    const replies = () =>
      r
        .piLogs()
        .filter((l) => l.type === 'extension_ui_response' && l.id === 'nc1')
        .map((l) => JSON.parse(l.value))
    await until(() => replies().some((v) => v.error))
    expect(replies().find((v) => v.error)).toEqual({ error: 'Hop cap reached; ask the owner' })
    const ids = replies()
      .filter((v) => v.id)
      .map((v) => v.id)
    expect(ids).toHaveLength(10)
    expect(new Set(ids).size).toBe(10) // a chain of distinct chats, not one reused id
    expect(await Effect.runPromise(r.chats.list())).toHaveLength(11) // the root + 10 created
    await r.close()
  })
})

describe('Chats: send_chat tool', () => {
  const A = 'chat-a'
  const B = 'chat-b'
  const fileOf = (r: ReturnType<typeof rig>, id: string, cwd?: string) =>
    join(r.root, sessionDirName(cwd ?? r.chatsCwd), `2026-01-01T10-00-00-000Z_${id}.jsonl`)
  const prompts = (r: ReturnType<typeof rig>) => r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'prompt')
  const injected = (r: ReturnType<typeof rig>) => prompts(r).filter((l) => l.message.startsWith('[from <#chat:'))
  const got = (r: ReturnType<typeof rig>, id: string) =>
    r
      .piLogs()
      .filter((l) => l.kind === 'got' && l.id === id)
      .map((l) => l.response)
  const rigS = () => {
    const r = rig({ newChat: true })
    r.chatFile(A, BASIC)
    r.chatFile(B, user('u1', null, 'other') + asst('a1', 'u1', 'ok'))
    return r
  }
  const sc = (o: object) => `sendchat:${JSON.stringify(o)}`
  /** A raises a request and returns pi's answer (`undefined` when a card was shown instead). */
  const ask = async (r: ReturnType<typeof rig>, msg: string) => {
    await Effect.runPromise(r.chats.send(A, body(msg)))
    const id = msg.startsWith('listchats') ? 'lc1' : 'sc1'
    await until(() => got(r, id).length > 0 || r.pi.live(fileOf(r, A)).dialogs.length > 0)
    return got(r, id)[0] ? JSON.parse(got(r, id)[0].value) : undefined
  }
  /** Nested `sendchat:` message: the chat holding it sends the next level to the other chat, `n` hops in all. */
  const chain = (n: number, from = A, to = B): string =>
    n === 0 ? 'end' : sc({ chat: to, text: chain(n - 1, to, from) })

  it('list: leaves out the caller and missing worktrees, newest first, place/status/active', async () => {
    const r = rigS()
    const repo = mkRepo(r.dir, r.fake)
    await Effect.runPromise(r.projects.create({ path: repo, name: 'Alpha' }))
    const wt = join(r.dir, 'live-wt')
    mkdirSync(wt)
    r.fake.worktrees.push({ repo, path: wt, branch: 'feat' })
    const gone = join(r.dir, 'gone-wt')
    r.raw.prepare("INSERT INTO repo_worktree (repo, path, branch) VALUES (?, ?, 'b')").run(repo, gone)
    r.chatFile('chat-p', user('u1', null, 'in project'), repo)
    r.chatFile('chat-gone', user('u1', null, 'x'), gone)
    r.chatFile('chat-live', user('u1', null, 'x'), wt)
    await Effect.runPromise(r.chats.close(B))
    const reply = await ask(r, 'listchats')
    const ids = reply.map((c: any) => c.id)
    expect(ids).not.toContain(A)
    expect(ids).not.toContain('chat-gone')
    expect(reply.find((c: any) => c.id === B)).toMatchObject({
      title: 'other',
      place: 'general',
      active: false,
      status: 'idle',
    })
    expect(reply.find((c: any) => c.id === 'chat-p')).toMatchObject({ place: 'Alpha' })
    expect(reply.find((c: any) => c.id === 'chat-live')).toMatchObject({ place: 'Alpha@feat' })
    const at = reply.map((c: any) => c.updatedAt)
    expect(at).toEqual([...at].sort((x: number, y: number) => y - x))
    expect(r.pi.live(fileOf(r, A)).dialogs).toEqual([]) // never shown
    await r.close()
  })

  it('list is capped at 50', async () => {
    const r = rigS()
    for (let i = 0; i < 60; i++) r.chatFile(`bulk-${i}`, user('u1', null, 'x'))
    expect(await ask(r, 'listchats')).toHaveLength(50)
    await r.close()
  })

  describe('list with a target', () => {
    const ids = (reply: any) => reply.map((c: any) => c.id).sort()
    const setup = async () => {
      const r = rigS()
      const repo = mkRepo(r.dir, r.fake)
      await go(r.projects.create({ path: repo, name: 'Alpha' }))
      const wt = join(r.dir, 'live-wt')
      mkdirSync(wt)
      r.fake.worktrees.push({ repo, path: wt, branch: 'feat' })
      return { ...r, repo, wt }
    }

    it('a project: its folder and worktree chats, no agent chats', async () => {
      const r = await setup()
      r.chatFile('chat-p', user('u1', null, 'x'), r.repo)
      r.chatFile('chat-wt', user('u1', null, 'x'), r.wt)
      expect(ids(await ask(r, 'listchats:alpha'))).toEqual(['chat-p', 'chat-wt'])
      await r.close()
    })

    it('an agent: only its chats, without the caller', async () => {
      const r = await setup()
      r.chatFile('chat-p', user('u1', null, 'x'), r.repo)
      expect(ids(await ask(r, 'listchats:agent:general'))).toEqual([B])
      await r.close()
    })

    it('the cap applies after the filter: a project chat older than 60 agent chats is listed', async () => {
      const r = await setup()
      r.chatFile('chat-p', user('u1', null, 'x'), r.repo)
      const newer = user('u1', null, 'x') + asst('a1', 'u1', 'y', '2026-02-01T10:00:00.000Z')
      for (let i = 0; i < 60; i++) r.chatFile(`bulk-${i}`, newer)
      expect(ids(await ask(r, 'listchats:Alpha'))).toEqual(['chat-p'])
      await r.close()
    })

    it('unknown → the error and the targets, not a list', async () => {
      const r = await setup()
      expect(await ask(r, 'listchats:nope')).toMatchObject({
        error: 'Unknown target: nope',
        targets: [{ id: 'agent:general' }, { id: `project:${r.repo}` }],
      })
      await r.close()
    })

    it('no other chats → an empty list', async () => {
      const r = await setup()
      expect(await ask(r, 'listchats:Alpha')).toEqual([])
      await r.close()
    })
  })

  it('A → B is delivered without a card, prefixed; an idle B is spawned and listed active, not seen', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.close(B))
    expect(await ask(r, sc({ chat: B, text: 'ping' }))).toEqual({
      ok: true,
      status: 'started',
      waiting: 0,
    })
    expect(injected(r)[0]!.message).toBe(
      '[from <#chat:chat-a> "hello" in general (an agent, not the owner); reply with send_chat chat="chat-a"]\n\nping',
    )
    expect(r.piLogs().filter((l) => l.kind === 'start')).toHaveLength(2) // B was spawned
    expect((await Effect.runPromise(r.chats.list())).find((c) => c.id === B)).toMatchObject({ active: true })
    expect(r.raw.prepare('SELECT * FROM session_seen WHERE session_id = ?').all(B)).toEqual([])
    await r.close()
  })

  it('a running target gets the message as steer', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(B, body('hold')))
    await until(() => r.pi.live(fileOf(r, B)).status === 'running')
    expect(await ask(r, sc({ chat: B, text: 'ping' }))).toEqual({ ok: true, status: 'queued', waiting: 1 })
    expect(injected(r)[0]!.streamingBehavior).toBe('steer')
    await r.pi.abort(fileOf(r, B))
    await r.close()
  })

  it('two sends to a busy target → waiting 2', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(B, body('hold')))
    await until(() => r.pi.live(fileOf(r, B)).status === 'running')
    const two = `${sc({ chat: B, text: 'one' })} ||| ${sc({ chat: B, text: 'two' }).slice(9)}`
    await Effect.runPromise(r.chats.send(A, body(two)))
    await until(() => got(r, 'sc2').length > 0)
    expect(got(r, 'sc1').map((g) => JSON.parse(g.value))).toEqual([{ ok: true, status: 'queued', waiting: 1 }])
    expect(got(r, 'sc2').map((g) => JSON.parse(g.value))).toEqual([{ ok: true, status: 'queued', waiting: 2 }])
    await r.pi.abort(fileOf(r, B))
    await r.close()
  })

  it('crossed: B already wrote to A (steering) → A gets an error, nothing goes to B', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(A, body(`wait ${sc({ chat: B, text: 'late' })}`)))
    await until(() => r.pi.live(fileOf(r, A)).status === 'running')
    await Effect.runPromise(r.chats.send(B, body(sc({ chat: A, text: 'first' }))))
    await until(() => got(r, 'sc1').length > 1)
    const replies = got(r, 'sc1').map((g) => JSON.parse(g.value))
    expect(replies).toContainEqual({ ok: true, status: 'queued', waiting: 1 })
    expect(replies).toContainEqual({
      error:
        'Not sent: <#chat:chat-b> already wrote to you and its message reaches you right after this step. Read it, then send again only if still needed.',
    })
    expect(injected(r).map((l) => l.message.slice(0, 14))).toEqual(['[from <#chat:c']) // only B → A
    expect(injected(r)[0]!.message).toMatch(/^\[from <#chat:chat-b> .*first$/s)
    await r.close()
  })

  it.each([
    ['unknown', { chat: 'nope', text: 'x' }],
    ['self', { chat: A, text: 'x' }],
    ['unsafe', { chat: '../x', text: 'x' }],
    ['empty text', { chat: B, text: ' ' }],
  ])('%s target → error, nothing delivered', async (_n, o) => {
    const r = rigS()
    expect(await ask(r, sc(o))).toMatchObject({ error: expect.any(String) })
    expect(injected(r)).toEqual([])
    await r.close()
  })

  it('a target needing a trust decision → error', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(A, body('hi')))
    await until(() => r.pi.live(fileOf(r, A)).status === 'idle' && r.pi.has(fileOf(r, A)))
    r.trustState.required = true // A's process is pooled already; only B would need a spawn
    await Effect.runPromise(r.chats.close(B))
    expect(await ask(r, sc({ chat: B, text: 'x' }))).toEqual({
      error: 'Target needs a trust decision; ask the owner to open it',
    })
    expect(injected(r)).toEqual([])
    expect((await Effect.runPromise(r.chats.list())).find((c) => c.id === B)).toMatchObject({ active: true }) // activated even though the send failed
    await r.close()
  })

  it("the owner's own send resets the count", async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(A, body(chain(11)))) // A holds count 10 when its 11th send raises the card
    const af = fileOf(r, A)
    await until(() => r.pi.live(af).dialogs.length === 1, 8000)
    await Effect.runPromise(r.chats.answerUi(A, { requestId: 'sc1', confirmed: false }))
    await until(() => r.pi.live(af).status === 'idle', 8000)
    await Effect.runPromise(r.chats.send(A, body(sc({ chat: B, text: 'again' })))) // would be hop 11 without the reset
    await until(() => injected(r).some((l) => l.message.endsWith('again')), 8000)
    expect(r.pi.live(af).dialogs).toEqual([])
    await r.close()
  }, 30_000)

  it('the 11th straight hop gets a card; accept delivers and resets the count', async () => {
    const r = rigS()
    // 11 hops raise the card in A; its text then makes B send one more (12th): only fine when accept reset the count.
    await Effect.runPromise(r.chats.send(A, body(chain(12))))
    const af = fileOf(r, A)
    await until(() => r.pi.live(af).dialogs.length === 1, 8000)
    expect(injected(r)).toHaveLength(10) // hops 1-10 went through
    expect(r.pi.live(af).dialogs[0]).toMatchObject({
      requestId: 'sc1',
      method: 'confirm',
      sendChat: { chat: B, place: 'general' },
    })
    expect(await Effect.runPromise(r.chats.answerUi(A, { requestId: 'sc1', confirmed: true }))).toEqual({ ok: true })
    await until(() => injected(r).some((l) => l.message.endsWith('\n\nend')), 8000)
    expect(injected(r)).toHaveLength(12)
    expect(JSON.parse(got(r, 'sc1')[10]!.value)).toEqual({
      ok: true,
      status: expect.any(String),
      waiting: expect.any(Number),
    })
    expect(r.pi.live(fileOf(r, B)).dialogs).toEqual([]) // the next hop was hop 1, not 12
    await r.close()
  }, 30_000)

  it('declining the card answers cancelled and delivers nothing', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(A, body(chain(11))))
    const af = fileOf(r, A)
    await until(() => r.pi.live(af).dialogs.length === 1, 8000)
    await Effect.runPromise(r.chats.answerUi(A, { requestId: 'sc1', confirmed: false }))
    await until(() => got(r, 'sc1').some((x) => x.cancelled))
    expect(injected(r)).toHaveLength(10)
    await r.close()
  }, 30_000)

  it('an owner send in the target resets the count too', async () => {
    const r = rigS()
    await Effect.runPromise(r.chats.send(B, body(chain(10, B, A)))) // the 10th hop (sent by A) leaves B at count 10
    await until(() => injected(r).length === 10, 8000)
    const bf = fileOf(r, B)
    await until(() => r.pi.live(bf).status === 'idle', 8000)
    await Effect.runPromise(r.chats.send(B, body(sc({ chat: A, text: 'again' })))) // hop 11 without the reset
    await until(() => injected(r).some((l) => l.message.endsWith('again')), 8000)
    expect(r.pi.live(bf).dialogs).toEqual([])
    await r.close()
  }, 30_000)

  it('an accepted card also resets the sender, so its next send raises no card', async () => {
    const r = rigS()
    // the card turn in A: first request is hop 11 (card), then A sends again in the same turn
    const lvl = (n: number, to: string, from: string): string =>
      n === 1
        ? `${sc({ chat: to, text: 'end' })} ||| ${JSON.stringify({ chat: to, text: 'second' })}`
        : sc({ chat: to, text: lvl(n - 1, from, to) })
    await Effect.runPromise(r.chats.send(A, body(lvl(11, B, A))))
    const af = fileOf(r, A)
    await until(() => r.pi.live(af).dialogs.length === 1, 8000)
    await Effect.runPromise(r.chats.answerUi(A, { requestId: 'sc1', confirmed: true }))
    await until(() => injected(r).some((l) => l.message.endsWith('\n\nsecond')), 8000) // would be a second card at count 10
    expect(r.pi.live(af).dialogs).toEqual([])
    await r.close()
  }, 30_000)

  it('a target that is moving → error, nothing delivered', async () => {
    const r = rig({
      newChat: true,
      spyPi: (pi) =>
        ({
          ...pi,
          fork: async (a: any) => {
            await sleep(500)
            return pi.fork(a)
          },
        }) as PiApi,
    })
    r.chatFile(A, BASIC)
    r.chatFile(B, user('u1', null, 'other'))
    const p = await Effect.runPromise(r.projects.create({ path: r.other, name: 'Alpha' }))
    const mv = Effect.runPromise(r.chats.moveTo(B, { cwd: p.path }))
    await sleep(150)
    expect(await ask(r, sc({ chat: B, text: 'x' }))).toEqual({ error: 'This chat is moving' })
    expect(injected(r)).toEqual([])
    await mv
    await r.close()
  })

  it('a <#chat:B> token as target works like a bare id', async () => {
    const r = rigS()
    expect(await ask(r, sc({ chat: `<#chat:${B}>`, text: 'ping' }))).toEqual({
      ok: true,
      status: 'started',
      waiting: 0,
    })
    expect(injected(r)[0]!.message).toMatch(/\n\nping$/)
    await r.close()
  })

  it('a prefixed first message never becomes a title or a later prefix', async () => {
    const r = rigS()
    const pre =
      '[from <#chat:chat-a> "hello" in general (an agent, not the owner); reply with send_chat chat="chat-a"]\n\nhello there'
    r.chatFile('chat-n', user('u1', null, pre) + asst('a1', 'u1', 'ok')) // file exists, no session name (auto-title failed)
    expect((await Effect.runPromise(r.chats.list())).find((c) => c.id === 'chat-n')!.title).toBe('hello there')
    r.chatFile(A, user('u1', null, pre) + asst('a1', 'u1', 'ok')) // the sender itself
    expect(await ask(r, sc({ chat: B, text: 'ping' }))).toMatchObject({ ok: true })
    expect(injected(r)[0]!.message).toMatch(/^\[from <#chat:chat-a> "hello there" in general /)
    await r.close()
  })

  it('new_chat: the prompt gets the prefix, the title comes from the raw prompt', async () => {
    const r = rigS()
    await Effect.runPromise(
      r.chats.send(A, body(`newchat:${JSON.stringify({ target: 'agent:general', prompt: 'hello there' })}`)),
    )
    const rep = () => r.piLogs().filter((l) => l.kind === 'cmd' && l.type === 'extension_ui_response' && l.id === 'nc1')
    await until(() => rep().length > 0)
    const res = JSON.parse(rep()[0].value)
    expect(injected(r)[0]!.message).toBe(
      '[from <#chat:chat-a> "hello" in general (an agent, not the owner); reply with send_chat chat="chat-a"]\n\nhello there',
    )
    expect((await Effect.runPromise(r.chats.list())).find((c) => c.id === res.id)!.title).toBe('hello there')
    await r.close()
  })
})
