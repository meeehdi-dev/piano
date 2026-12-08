import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { fakeGit } from './fake-git'
import { makeProjects } from '../server/services/Projects'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const setup = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'projects-')))
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  migrate(raw)
  const fake = fakeGit()
  const p = makeProjects(makeDb(raw), undefined, fake.exec)
  const repo = (name = 'repo') => {
    const r = join(dir, name); mkdirSync(r)
    fake.repos.add(r)
    return r
  }
  return { dir, raw, p, repo }
}
describe('Db', () => {
  it('migrates twice without error', () => {
    const raw = new DatabaseSync(':memory:')
    migrate(raw); migrate(raw)
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r: any) => r.name))
      .toEqual(expect.arrayContaining(['project', 'project_repo', 'session_seen']))
  })
})

describe('repo path validation', () => {
  it('rejects relative, missing, non-git and non-toplevel paths', async () => {
    const s = setup()
    const proj = await go(s.p.create('x'))
    for (const bad of ['relative/path', join(s.dir, 'nope'), s.dir, 42]) {
      expect((await fail(s.p.addRepo(proj.id, bad)))._tag).toBe('BadRequest')
    }
    const r = s.repo(); mkdirSync(join(r, 'sub'))
    expect((await fail(s.p.addRepo(proj.id, join(r, 'sub'))))._tag).toBe('BadRequest')
    expect((await go(s.p.get(proj.id))).repos).toEqual([])
  })

  it('accepts a git top-level (symlinks resolved), rejects duplicates', async () => {
    const s = setup()
    const proj = await go(s.p.create('x'))
    const r = s.repo()
    const link = join(s.dir, 'link'); symlinkSync(r, link)
    const out = await go(s.p.addRepo(proj.id, link))
    expect(out.repos.map((x) => x.path)).toEqual([r])
    expect((await fail(s.p.addRepo(proj.id, r)))._tag).toBe('BadRequest')
  })
})

describe('project CRUD', () => {
  it('create / update / list / validation', async () => {
    const s = setup()
    expect((await fail(s.p.create('  ')))._tag).toBe('BadRequest')
    const a = await go(s.p.create(' A '))
    expect(a.name).toBe('A')
    expect((await go(s.p.update(a.id, { name: 'B' }))).name).toBe('B')
    expect((await go(s.p.list())).map((x) => x.name)).toEqual(['B'])
    expect((await fail(s.p.update('nope', { name: 'C' })))._tag).toBe('NotFound')
    expect((await fail(s.p.remove('nope')))._tag).toBe('NotFound')
  })
})

describe('project icons', () => {
  it('create with icon, reject invalid, patch and reset', async () => {
    const s = setup()
    expect((await go(s.p.create('A', 'rocket'))).icon).toBe('rocket')
    expect((await go(s.p.create('N'))).icon).toBeNull()
    expect((await fail(s.p.create('X', 'not-an-icon')))._tag).toBe('BadRequest')
    const a = await go(s.p.create('B'))
    expect((await go(s.p.update(a.id, { icon: 'rocket' }))).icon).toBe('rocket')
    const n = await go(s.p.update(a.id, { name: 'C' }))
    expect([n.name, n.icon]).toEqual(['C', 'rocket'])
    expect((await go(s.p.update(a.id, { icon: null }))).icon).toBeNull()
    expect((await fail(s.p.update(a.id, { icon: 'nope-nope' })))._tag).toBe('BadRequest')
    expect((await fail(s.p.update(a.id, {})))._tag).toBe('BadRequest')
  })
})

describe('repos', () => {
  it('remove repo and delete project', async () => {
    const s = setup()
    const proj = await go(s.p.create('x')); const r = s.repo()
    await go(s.p.addRepo(proj.id, r))
    expect((await go(s.p.byCwd(r)))?.repo).toBe(r)
    await go(s.p.removeRepo(proj.id, r))
    expect(await go(s.p.byCwd(r))).toBeUndefined()
    await go(s.p.remove(proj.id))
    expect((await fail(s.p.get(proj.id)))._tag).toBe('NotFound')
  })
})

describe('Projects: own folder', () => {
  it('cwd is DATA_DIR/projects/<id>; cwds lists it without repo; byCwd resolves it', async () => {
    const { p } = setup()
    const proj = await go(p.create('A'))
    expect(proj.cwd.endsWith(`/projects/${proj.id}`)).toBe(true)
    expect(await go(p.cwds())).toEqual([{ cwd: proj.cwd, projectId: proj.id }])
    const h = await go(p.byCwd(proj.cwd))
    expect(h?.project.id).toBe(proj.id)
    expect(h?.repo).toBeUndefined()
  })
})
