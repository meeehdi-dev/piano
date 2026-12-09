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
  it('lists General first', async () => {
    const s = setup()
    await go(s.a.create({ name: 'Writer' }))
    const l = await go(s.a.list())
    expect(l.map((x) => x.name)).toEqual(['General', 'Writer'])
    expect(l[0]).toMatchObject({ id: 'general', builtin: true, cwd: s.chats })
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
    for (const bad of ['rel/path', join(s.home, 'missing'), file, outside, taken, s.chats, proj.cwd, repo]) {
      expect((await fail(s.a.create({ name: 'x', cwd: bad })))._tag).toBe('BadRequest')
    }
    // chats folder inside home
    const s2 = setup()
    const inHome = makeAgents(s2.db, s2.projects, s2.dataDir, join(s2.home, 'chats'), s2.home)
    mkdirSync(join(s2.home, 'chats'))
    expect((await fail(inHome.create({ name: 'x', cwd: join(s2.home, 'chats') })))._tag).toBe('BadRequest')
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

  it('updates; General is editable but not deletable', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'a' }))
    expect(await go(s.a.update(a.id, { name: 'b', icon: 'bot' }))).toMatchObject({ name: 'b', icon: 'bot' })
    expect((await fail(s.a.update(a.id, { icon: 'nope-not-an-icon' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.remove('general')))._tag).toBe('BadRequest')
    expect((await fail(s.a.update('zzz', { name: 'x' })))._tag).toBe('NotFound')
  })

  it('General can be renamed and its icon set/reset', async () => {
    const s = setup()
    expect(await go(s.a.update('general', { name: ' Home ' }))).toMatchObject({ name: 'Home', icon: null, builtin: true, cwd: s.chats })
    expect(await go(s.a.update('general', { icon: 'bot' }))).toMatchObject({ name: 'Home', icon: 'bot' })
    expect((await go(s.a.list()))[0]).toMatchObject({ id: 'general', name: 'Home', icon: 'bot' })
    expect(await go(s.a.byCwd(s.chats))).toMatchObject({ name: 'Home', icon: 'bot' })
    expect(await go(s.a.update('general', { icon: null }))).toMatchObject({ name: 'Home', icon: null })
    expect((await fail(s.a.update('general', { name: '  ' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.update('general', { icon: 'nope-not-an-icon' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.update('general', {})))._tag).toBe('BadRequest')
    expect((await fail(s.a.remove('general')))._tag).toBe('BadRequest')
  })

  it('delete leaves the folder', async () => {
    const s = setup()
    const a = await go(s.a.create({ name: 'a', instructions: 'x' }))
    await go(s.a.remove(a.id))
    expect(existsSync(join(a.cwd, 'AGENTS.md'))).toBe(true)
    expect((await go(s.a.list())).length).toBe(1)
  })
})
