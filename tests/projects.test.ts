import { Effect } from 'effect'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeHerdr } from '../server/services/Herdr'
import { makeProjects } from '../server/services/Projects'

const FAKE = resolve(__dirname, 'fixtures/fake-herdr.mjs')
chmodSync(FAKE, 0o755)

const UP = { sessions: [{ default: true, name: 'default', running: true }] }
const DOWN = { sessions: [{ default: true, name: 'default', running: false }] }

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const setup = (script: Record<string, unknown>) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'projects-')))
  const log = join(dir, 'log'); const sc = join(dir, 'script.json')
  writeFileSync(log, ''); writeFileSync(sc, JSON.stringify({ 'session list': { out: UP }, ...script }))
  process.env.FAKE_HERDR_LOG = log; process.env.FAKE_HERDR_SCRIPT = sc
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  migrate(raw)
  const p = makeProjects(makeDb(raw), makeHerdr(FAKE))
  const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { args: string[] }).args)
  const repo = (name = 'repo') => {
    const r = join(dir, name); mkdirSync(r)
    execFileSync('git', ['init', '-q', r])
    return r
  }
  return { dir, raw, p, calls, repo }
}
afterEach(() => { delete process.env.FAKE_HERDR_LOG; delete process.env.FAKE_HERDR_SCRIPT })

const WS_LIST = { 'workspace list': { out: { result: { workspaces: [] } } } }
const WS_CREATE = { 'workspace create': { out: { result: { workspace: { workspace_id: 'w1' } } } } }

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
    const s = setup({})
    const proj = await go(s.p.create('x'))
    for (const bad of ['relative/path', join(s.dir, 'nope'), s.dir, 42]) {
      expect((await fail(s.p.addRepo(proj.id, bad)))._tag).toBe('BadRequest')
    }
    const r = s.repo(); mkdirSync(join(r, 'sub'))
    expect((await fail(s.p.addRepo(proj.id, join(r, 'sub'))))._tag).toBe('BadRequest')
    expect((await go(s.p.get(proj.id))).repos).toEqual([])
  })

  it('accepts a git top-level (symlinks resolved), rejects duplicates', async () => {
    const s = setup({ ...WS_LIST, ...WS_CREATE, 'worktree list': { out: { result: { worktrees: [] } } } })
    const proj = await go(s.p.create('x'))
    const r = s.repo()
    const link = join(s.dir, 'link'); symlinkSync(r, link)
    const out = await go(s.p.addRepo(proj.id, link))
    expect(out.herdr).toBe('online')
    expect(out.project.repos.map((x) => x.path)).toEqual([r])
    expect((await fail(s.p.addRepo(proj.id, r)))._tag).toBe('BadRequest')
  })
})

describe('herdr mirroring', () => {
  it('add repo creates the workspace with --no-focus', async () => {
    const s = setup({ ...WS_LIST, ...WS_CREATE, 'worktree list': { out: { result: { worktrees: [] } } } })
    const proj = await go(s.p.create('x')); const r = s.repo()
    await go(s.p.addRepo(proj.id, r))
    expect(s.calls()).toContainEqual(['workspace', 'create', '--cwd', r, '--label', 'repo', '--no-focus'])
  })

  it('suggest: unique non-linked repo roots from herdr; offline → []', async () => {
    const s = setup({ 'workspace list': { out: { result: { workspaces: [
      { workspace_id: 'a', label: 'x', worktree: { repo_root: '/r/one', is_linked_worktree: false, checkout_path: '/r/one' } },
      { workspace_id: 'b', label: 'x', worktree: { repo_root: '/r/one', is_linked_worktree: false, checkout_path: '/r/one' } },
      { workspace_id: 'c', label: 'x', worktree: { repo_root: '/r/two', is_linked_worktree: true, checkout_path: '/w/two' } },
      { workspace_id: 'd', label: 'plain' },
    ] } } } })
    expect(await go(s.p.suggest())).toEqual([{ path: '/r/one', name: 'one' }])
    const off = setup({ 'workspace list': { err: 'failed to connect to herdr socket', code: 1 } })
    expect(await go(off.p.suggest())).toEqual([])
  })

  it('herdr offline: repo still saved, reported offline', async () => {
    const s = setup({ 'session list': { out: DOWN } })
    const proj = await go(s.p.create('x')); const r = s.repo()
    const out = await go(s.p.addRepo(proj.id, r))
    expect(out.herdr).toBe('offline')
    expect(out.project.repos).toHaveLength(1)
    expect(out.project.repos[0]!.worktrees).toEqual([])
  })

  it('delete project and remove repo never call herdr', async () => {
    const s = setup({ ...WS_LIST, ...WS_CREATE, 'worktree list': { out: { result: { worktrees: [] } } } })
    const proj = await go(s.p.create('x')); const r = s.repo()
    await go(s.p.addRepo(proj.id, r))
    const before = s.calls().length
    await go(s.p.removeRepo(proj.id, r))
    await go(s.p.remove(proj.id))
    expect(s.calls().length).toBe(before)
    expect((await fail(s.p.get(proj.id)))._tag).toBe('NotFound')
    expect(s.raw.prepare('SELECT COUNT(*) AS n FROM project_repo').get()).toEqual({ n: 0 })
    expect(s.calls().flat()).not.toEqual(expect.arrayContaining(['close']))
  })

  it('worktree create passes branch and base; validates them and the repo', async () => {
    const s = setup({
      ...WS_LIST, ...WS_CREATE,
      'worktree list': { out: { result: { worktrees: [{ branch: 'feat', is_linked_worktree: true, path: '/w/feat' }] } } },
      'worktree create': { out: { result: { worktree: { path: '/w/feat' }, workspace: { workspace_id: 'w2' } } } },
    })
    const proj = await go(s.p.create('x')); const r = s.repo()
    await go(s.p.addRepo(proj.id, r))
    const wt = await go(s.p.createWorktree(proj.id, r, 'feat', 'main'))
    expect(wt.path).toBe('/w/feat')
    expect(s.calls()).toContainEqual(['worktree', 'create', '--cwd', r, '--branch', 'feat', '--base', 'main', '--label', 'feat', '--no-focus'])
    const n = s.calls().length
    for (const [repo, b, base] of [[r, '--x', 'main'], [r, 'a b', 'main'], [r, 'ok', '-h'], [r, 'a..b', 'main'], [join(s.dir, 'other'), 'ok', 'main']]) {
      expect((await fail(s.p.createWorktree(proj.id, repo!, b, base)))._tag).toBe('BadRequest')
    }
    expect(s.calls().length).toBe(n)
    expect((await go(s.p.get(proj.id))).repos[0]!.worktrees).toEqual([{ path: '/w/feat', branch: 'feat' }])
  })
})

describe('project CRUD', () => {
  it('create / rename / list / validation', async () => {
    const s = setup({})
    expect((await fail(s.p.create('  ')))._tag).toBe('BadRequest')
    const a = await go(s.p.create(' A '))
    expect(a.name).toBe('A')
    expect((await go(s.p.rename(a.id, 'B'))).name).toBe('B')
    expect((await go(s.p.list())).map((x) => x.name)).toEqual(['B'])
    expect((await fail(s.p.rename('nope', 'C')))._tag).toBe('NotFound')
    expect((await fail(s.p.remove('nope')))._tag).toBe('NotFound')
  })
})
