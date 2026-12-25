import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { fakeGit } from './fake-git'
import { hasSessionFiles, makeProjects } from '../server/services/Projects'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const setup = (hasSessions?: boolean) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'projects-')))
  const dataDir = join(home, '.piano')
  mkdirSync(dataDir)
  const raw = new DatabaseSync(':memory:')
  migrate(raw)
  const fake = fakeGit()
  const p = makeProjects(makeDb(raw), fake.exec, {
    home,
    dataDir,
    ...(hasSessions !== undefined && { hasSessions: () => Effect.succeed(hasSessions) }),
  })
  const folder = (name: string, git = false) => {
    const r = join(home, name)
    mkdirSync(r, { recursive: true })
    if (git) {
      fake.repos.add(r)
      fake.branches.add('main')
    }
    return r
  }
  return { home, dataDir, raw, p, fake, folder }
}

describe('Db', () => {
  it('migrates twice, drops the old tables and keeps project_folder + agent_order rows', () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE project (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER, icon TEXT, position INTEGER);
      CREATE TABLE project_repo (project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE, path TEXT NOT NULL, position INTEGER, PRIMARY KEY (project_id, path));
      CREATE TABLE agent (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, cwd TEXT NOT NULL UNIQUE, created_at INTEGER, updated_at INTEGER, position INTEGER);
      CREATE TABLE general_agent (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT, icon TEXT);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE project_folder (path TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, position INTEGER, git INTEGER NOT NULL);
      CREATE TABLE agent_order (name TEXT PRIMARY KEY, position INTEGER NOT NULL);
      INSERT INTO project (id, name) VALUES ('p1', 'Old');
      INSERT INTO project_repo (project_id, path) VALUES ('p1', '/old/repo');
      INSERT INTO agent (id, name, cwd) VALUES ('a1', 'Old agent', '/old/agent');
      INSERT INTO general_agent (id, name) VALUES (1, 'General');
      INSERT INTO meta (key, value) VALUES ('k', 'v');
      INSERT INTO project_folder (path, name, position, git) VALUES ('/kept', 'Kept', 0, 1);
      INSERT INTO agent_order (name, position) VALUES ('kept-agent', 3);
    `)
    migrate(raw)
    migrate(raw)
    const tables = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r: any) => r.name)
    expect(tables).toEqual([
      'agent_order',
      'chat_active',
      'chat_icon',
      'project_folder',
      'repo_worktree',
      'session_seen',
    ])
    expect(raw.prepare('SELECT path, name, position, git FROM project_folder').all()).toEqual([
      { path: '/kept', name: 'Kept', position: 0, git: 1 },
    ])
    expect(raw.prepare('SELECT name, position FROM agent_order').all()).toEqual([{ name: 'kept-agent', position: 3 }])
  })
})

describe('project path rules', () => {
  it('rejects relative, missing, non-string, outside $HOME, $HOME itself, DATA_DIR and duplicates', async () => {
    const s = setup()
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'outside-')))
    mkdirSync(join(s.dataDir, 'agents'))
    for (const bad of [
      'relative/path',
      join(s.home, 'nope'),
      42,
      outside,
      s.home,
      s.dataDir,
      join(s.dataDir, 'agents'),
    ])
      expect((await fail(s.p.create({ path: bad })))._tag).toBe('BadRequest')
    const a = s.folder('a')
    await go(s.p.create({ path: a }))
    expect((await fail(s.p.create({ path: a })))._tag).toBe('BadRequest')
    expect((await go(s.p.list())).map((x) => x.path)).toEqual([a])
  })

  it('canonicalizes symlinks; git flag only for a git top-level', async () => {
    const s = setup()
    const repo = s.folder('repo', true)
    s.folder('repo/sub')
    const plain = s.folder('plain')
    const link = join(s.home, 'link')
    symlinkSync(repo, link)
    const a = await go(s.p.create({ path: link }))
    expect([a.path, a.git, a.name]).toEqual([repo, true, 'repo'])
    expect((await go(s.p.create({ path: join(repo, 'sub') }))).git).toBe(false)
    expect((await go(s.p.create({ path: plain }))).git).toBe(false)
  })
})

describe('git init after adding', () => {
  it('a plain folder becomes git on read; a subfolder of a repo does not', async () => {
    const s = setup()
    const repo = s.folder('repo', true)
    const sub = s.folder('repo/sub')
    const plain = s.folder('plain')
    await go(s.p.create({ path: sub }))
    await go(s.p.create({ path: plain }))
    const spawned = s.fake.calls.length
    expect((await go(s.p.get(plain))).git).toBe(false)
    expect(s.fake.calls.length).toBe(spawned)
    mkdirSync(join(plain, '.git'))
    s.fake.repos.add(plain)
    expect((await go(s.p.byCwd(plain)))?.project.git).toBe(true)
    expect(s.raw.prepare('SELECT git FROM project_folder WHERE path = ?').get(plain)).toEqual({ git: 1 })
    expect((await go(s.p.cwds())).map((c) => c.cwd)).toEqual([plain])
    mkdirSync(join(sub, '.git'))
    s.fake.on('rev-parse --show-toplevel', { out: `${repo}\n` })
    expect((await go(s.p.get(sub))).git).toBe(false)
  })
})

describe('project CRUD', () => {
  it('create / update / list / remove / validation', async () => {
    const s = setup()
    const a = await go(s.p.create({ path: s.folder('a'), name: ' A ', icon: 'rocket' }))
    expect([a.name, a.icon, a.position]).toEqual(['A', 'rocket', 0])
    expect((await go(s.p.create({ path: s.folder('b') }))).position).toBe(1)
    expect((await fail(s.p.create({ path: s.folder('c'), name: '  ' })))._tag).toBe('BadRequest')
    expect((await fail(s.p.create({ path: s.folder('c'), icon: 'not-an-icon' })))._tag).toBe('BadRequest')
    const u = await go(s.p.update(a.path, { name: 'B' }))
    expect([u.name, u.icon]).toEqual(['B', 'rocket'])
    expect((await go(s.p.update(a.path, { icon: null }))).icon).toBeNull()
    expect((await fail(s.p.update(a.path, {})))._tag).toBe('BadRequest')
    expect((await fail(s.p.update(a.path, { icon: 'nope-nope' })))._tag).toBe('BadRequest')
    expect((await fail(s.p.update('/nope', { name: 'C' })))._tag).toBe('NotFound')
    expect((await fail(s.p.remove('/nope')))._tag).toBe('NotFound')
    await go(s.p.remove(a.path))
    expect((await fail(s.p.get(a.path)))._tag).toBe('NotFound')
  })

  it('reorder needs every path exactly once', async () => {
    const s = setup()
    const a = await go(s.p.create({ path: s.folder('a') }))
    const b = await go(s.p.create({ path: s.folder('b') }))
    await go(s.p.reorder([b.path, a.path]))
    expect((await go(s.p.list())).map((x) => x.name)).toEqual(['b', 'a'])
    for (const bad of ['x', [a.path], [a.path, a.path], [a.path, '/nope'], [a.path, b.path, a.path]])
      expect((await fail(s.p.reorder(bad)))._tag).toBe('BadRequest')
  })
})

describe('cwds / byCwd', () => {
  it('cwds lists only git projects (head) and their worktrees (branch, missing); byCwd resolves both', async () => {
    const s = setup()
    const repo = s.folder('repo', true)
    const plain = s.folder('plain')
    const wt = join(s.home, 'wt')
    s.fake.worktrees.push({ repo, path: wt, branch: 'feat' })
    await go(s.p.create({ path: repo }))
    await go(s.p.create({ path: plain }))
    expect(await go(s.p.cwds())).toEqual([
      { cwd: repo, project: repo, head: 'main' },
      { cwd: wt, project: repo, branch: 'feat', missing: true },
    ])
    expect(await go(s.p.byCwd(repo))).toMatchObject({ project: { path: repo, git: true } })
    expect((await go(s.p.byCwd(repo)))?.branch).toBeUndefined()
    expect(await go(s.p.byCwd(plain))).toMatchObject({ project: { path: plain, git: false } })
    expect(await go(s.p.byCwd(wt))).toMatchObject({ project: { path: repo }, branch: 'feat' })
    expect(await go(s.p.byCwd(join(s.home, 'other')))).toBeUndefined()
  })

  it('remove forgets the remembered worktrees', async () => {
    const s = setup()
    const repo = s.folder('repo', true)
    s.fake.worktrees.push({ repo, path: join(s.home, 'wt'), branch: 'feat' })
    await go(s.p.create({ path: repo }))
    await go(s.p.cwds())
    expect(s.raw.prepare('SELECT COUNT(*) AS n FROM repo_worktree').get()).toEqual({ n: 1 })
    await go(s.p.remove(repo))
    expect(s.raw.prepare('SELECT COUNT(*) AS n FROM repo_worktree').get()).toEqual({ n: 0 })
  })

  const rows = (s: ReturnType<typeof setup>) => s.raw.prepare('SELECT path, branch FROM repo_worktree').all()

  it('forgets a saved worktree whose folder is gone, git no longer lists it and no chats remain', async () => {
    const s = setup(false)
    const repo = s.folder('repo', true)
    const gone = join(s.home, 'gone')
    await go(s.p.create({ path: repo }))
    await go(s.p.rememberWorktree(repo, gone, 'old'))
    expect((await go(s.p.cwds())).map((c) => c.cwd)).toEqual([repo])
    expect(rows(s)).toEqual([])
  })

  it('keeps a missing worktree that still has chats (shown as missing)', async () => {
    const s = setup(true)
    const repo = s.folder('repo', true)
    const gone = join(s.home, 'gone')
    await go(s.p.create({ path: repo }))
    await go(s.p.rememberWorktree(repo, gone, 'old'))
    expect(await go(s.p.cwds())).toContainEqual({ cwd: gone, project: repo, branch: 'old', missing: true })
    expect(rows(s)).toHaveLength(1)
  })

  it('keeps a saved worktree whose folder exists', async () => {
    const s = setup(false)
    const repo = s.folder('repo', true)
    const wt = s.folder('wt')
    await go(s.p.create({ path: repo }))
    await go(s.p.rememberWorktree(repo, wt, 'old'))
    expect((await go(s.p.cwds())).map((c) => c.cwd)).toEqual([repo, wt])
    expect(rows(s)).toHaveLength(1)
  })

  it('does not list or store a prunable worktree', async () => {
    const s = setup(false)
    const repo = s.folder('repo', true)
    s.fake.worktrees.push({ repo, path: join(s.home, 'wt'), branch: 'feat', prunable: true })
    await go(s.p.create({ path: repo }))
    expect((await go(s.p.cwds())).map((c) => c.cwd)).toEqual([repo])
    expect(rows(s)).toEqual([])
  })

  it('forget drops the cached list, so the new head shows at once', async () => {
    const s = setup()
    const repo = s.folder('repo', true)
    await go(s.p.create({ path: repo }))
    await go(s.p.cwds())
    s.fake.on('worktree list', { out: `worktree ${repo}\nHEAD abc\nbranch refs/heads/next\n` })
    expect((await go(s.p.cwds()))[0]!.head).toBe('main')
    await go(s.p.forget(repo))
    expect((await go(s.p.cwds()))[0]!.head).toBe('next')
  })

  it('updates the stored branch when a live worktree changes branch', async () => {
    const s = setup(true)
    const repo = s.folder('repo', true)
    const wt = s.folder('wt')
    s.fake.worktrees.push({ repo, path: wt, branch: 'a' })
    await go(s.p.create({ path: repo }))
    await go(s.p.cwds())
    s.fake.worktrees[0]!.branch = 'b'
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 11_000)
    try {
      await go(s.p.cwds())
    } finally {
      spy.mockRestore()
    }
    expect(rows(s)).toEqual([{ path: wt, branch: 'b' }])
  })
})

describe('hasSessionFiles', () => {
  it('is false for no files, true for files, and true when listing fails', async () => {
    expect(await go(hasSessionFiles('/x', async () => []))).toBe(false)
    expect(await go(hasSessionFiles('/x', async () => ['/x/a.jsonl']))).toBe(true)
    expect(
      await go(
        hasSessionFiles('/x', async () => {
          throw new Error('EACCES')
        }),
      ),
    ).toBe(true)
  })
})
