import { Effect } from 'effect'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeAgents } from '../server/services/Agents'
import { makeProjects } from '../server/services/Projects'
import { fakeGit } from './fake-git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agents-')))
  const home = join(root, 'home'); const dataDir = join(root, 'data'); const chats = join(dataDir, 'chats')
  mkdirSync(home); mkdirSync(chats, { recursive: true })
  const raw = new DatabaseSync(':memory:')
  migrate(raw)
  const db = makeDb(raw)
  const fake = fakeGit()
  const projects = makeProjects(db, dataDir, fake.exec)
  const a = makeAgents(db, projects, dataDir, chats, home)
  Effect.runSync(a.seedGeneral())
  const dir = (n: string) => { const d = join(home, n); mkdirSync(d); return d }
  return { root, home, dataDir, chats, raw, db, fake, projects, a, dir }
}

describe('agent migration', () => {
  it('migrates twice', () => {
    const raw = new DatabaseSync(':memory:')
    migrate(raw); migrate(raw)
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name='agent'").all()).toHaveLength(1)
  })
})

describe('agents', () => {
  it('lists the seeded General first, as a normal agent', async () => {
    const s = setup()
    await go(s.a.create({ name: 'Writer' }))
    const l = await go(s.a.list())
    expect(l.map((x) => x.name)).toEqual(['General', 'Writer'])
    expect(l[0]).toMatchObject({ id: 'general', cwd: s.chats })
    expect(l[0]).not.toHaveProperty('builtin')
  })

  it('reorder: General is draggable like any agent', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'A' })); const b = await go(s.a.create({ name: 'B' })); const c = await go(s.a.create({ name: 'C' }))
    await go(s.a.reorder([c.id, a.id, b.id, 'general']))
    expect((await go(s.a.list())).map((x) => x.name)).toEqual(['C', 'A', 'B', 'General'])
    await go(s.a.reorder(['general', c.id, a.id, b.id]))
    expect((await go(s.a.list())).map((x) => x.name)).toEqual(['General', 'C', 'A', 'B'])
    expect((await fail(s.a.reorder([1])))._tag).toBe('BadRequest')
  })

  it('rejects bad cwd', async () => {
    const s = setup()
    const file = join(s.home, 'f'); writeFileSync(file, '')
    const outside = join(s.root, 'outside'); mkdirSync(outside)
    const proj = await go(s.projects.create('p'))
    const repo = s.dir('repo'); s.fake.repos.add(repo)
    await go(s.projects.addRepo(proj.id, repo))
    const taken = s.dir('taken')
    await go(s.a.create({ name: 'one', cwd: taken }))
    mkdirSync(proj.cwd, { recursive: true })
    for (const bad of ['rel/path', join(s.home, 'missing'), file, outside, taken, proj.cwd, repo]) {
      expect((await fail(s.a.create({ name: 'x', cwd: bad })))._tag).toBe('BadRequest')
    }
  })

  it('stores the canonical path (symlink resolved)', async () => {
    const s = setup()
    const real = s.dir('real'); const link = join(s.home, 'link'); symlinkSync(real, link)
    expect((await go(s.a.create({ name: 'x', cwd: link }))).cwd).toBe(real)
    expect((await fail(s.a.create({ name: 'y', cwd: real })))._tag).toBe('BadRequest')
  })

  it('creates a slug folder with AGENTS.md; existing folder -> 400', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'My Agent!', instructions: 'Be nice' }))
    expect(a.cwd).toBe(join(s.dataDir, 'agents', 'my-agent'))
    expect(readFileSync(join(a.cwd, 'AGENTS.md'), 'utf8')).toBe('Be nice\n')
    expect((await fail(s.a.create({ name: 'my agent' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.create({ name: '???' })))._tag).toBe('BadRequest')
  })

  it('never overwrites an existing AGENTS.md', async () => {
    const s = setup()
    const d = s.dir('mine'); writeFileSync(join(d, 'AGENTS.md'), 'keep')
    await go(s.a.create({ name: 'm', cwd: d, instructions: 'new' }))
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('keep')
  })

  it('updates; unknown id is 404', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'a' }))
    expect(await go(s.a.update(a.id, { name: 'b', icon: 'bot' }))).toMatchObject({ name: 'b', icon: 'bot' })
    expect((await fail(s.a.update(a.id, { icon: 'nope-not-an-icon' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.update('zzz', { name: 'x' })))._tag).toBe('NotFound')
  })

  it('seed runs once: a deleted General is not re-created; an existing agent for the folder skips it', async () => {
    const s = setup()
    await go(s.a.remove('general'))
    await go(s.a.seedGeneral())
    expect(await go(s.a.list())).toEqual([])
    const t = setup() // fresh db without the seed flag, name/icon from the legacy row
    t.raw.exec("DELETE FROM agent; DELETE FROM meta; INSERT INTO general_agent (id, name, icon) VALUES (1, 'Home', 'bot')")
    await go(t.a.seedGeneral()); await go(t.a.seedGeneral())
    expect(await go(t.a.list())).toMatchObject([{ id: 'general', name: 'Home', icon: 'bot', cwd: t.chats }])
    const u = setup()
    u.raw.exec("DELETE FROM agent; DELETE FROM meta")
    u.raw.prepare("INSERT INTO agent (id, name, cwd) VALUES ('mine', 'Mine', ?)").run(u.chats)
    const mine = { id: 'mine' }
    await go(u.a.seedGeneral())
    expect((await go(u.a.list())).map((x) => x.id)).toEqual([mine.id])
  })

  it('delete leaves the folder', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'a', instructions: 'x' }))
    await go(s.a.remove(a.id))
    expect(existsSync(join(a.cwd, 'AGENTS.md'))).toBe(true)
    expect((await go(s.a.list())).map((x) => x.id)).toEqual(['general'])
  })
})
