import { Effect } from 'effect'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeProjects } from '../server/services/Projects'
import { addWorktree, checkBranch, diffFiles, diffStat, fetchAll, isWorktreeOf, listWorktrees, numstatFiles, parseNumstat, parseWorktrees, syncRepo } from '../server/utils/git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const bad = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env })

const gitc = (cwd: string, ...a: string[]) => git(cwd, ...a).toString().trim()

const mk = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'git-')))
  const repo = join(dir, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(join(repo, 'a.txt'), 'a')
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'init')
  return { dir, repo }
}

describe('parseWorktrees', () => {
  it('skips main and bare, reads branch or detached', () => {
    const out = 'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w1\nHEAD abc\nbranch refs/heads/feat/x\n\nworktree /w2\nHEAD abc\ndetached\n\nworktree /b\nbare\n'
    expect(parseWorktrees(out)).toEqual([{ path: '/w1', branch: 'feat/x' }, { path: '/w2', branch: 'detached' }])
  })
})

describe('checkBranch', () => {
  it('accepts valid, rejects invalid and existing', async () => {
    const { repo } = mk()
    await go(checkBranch(repo, 'feat/x'))
    for (const b of ['a..b', '-x', 'x.lock', 'a b', '']) expect((await bad(checkBranch(repo, b))).message).toBe('Invalid branch name')
    expect((await bad(checkBranch(repo, 'main'))).message).toBe('Branch main already exists')
  })
})

describe('addWorktree', () => {
  it('branches from HEAD, leaves dirty file in main', async () => {
    const { dir, repo } = mk()
    writeFileSync(join(repo, 'dirty.txt'), 'x')
    const wt = join(dir, 'wt', 'feat')
    await go(addWorktree(repo, wt, 'feat'))
    expect(existsSync(join(wt, 'dirty.txt'))).toBe(false)
    expect(git(wt, 'status', '--porcelain').toString()).toBe('')
    expect(git(repo, 'status', '--porcelain').toString()).toContain('dirty.txt')
    expect(await go(listWorktrees(repo))).toEqual([{ path: wt, branch: 'feat' }])
    expect(await go(isWorktreeOf(repo, wt, 'feat'))).toBe(true)
    expect(await go(isWorktreeOf(repo, wt, 'other'))).toBe(false)
    expect((await bad(addWorktree(repo, join(dir, 'w2'), 'feat'))).message).toMatch(/feat/)
  })
})

describe('Projects worktrees', () => {
  it('byCwd resolves worktrees; removed ones stay listed as missing', async () => {
    const { dir, repo } = mk()
    const raw = new DatabaseSync(':memory:'); migrate(raw); migrate(raw)
    const p = makeProjects(makeDb(raw))
    const proj = await go(p.create('x')); await go(p.addRepo(proj.id, repo))
    const wt = join(dir, 'wt')
    await go(addWorktree(repo, wt, 'feat'))
    const h = await go(p.byCwd(wt))
    expect([h?.project.id, h?.repo, h?.branch]).toEqual([proj.id, repo, 'feat'])
    git(repo, 'worktree', 'remove', wt)
    const p2 = makeProjects(makeDb(raw)) // fresh cache
    expect((await go(p2.cwds())).filter((c) => c.repo)).toEqual([
      { cwd: repo, repo, projectId: proj.id },
      { cwd: wt, repo, branch: 'feat', missing: true, projectId: proj.id },
    ])
    await go(p2.removeRepo(proj.id, repo))
    expect(raw.prepare('SELECT COUNT(*) AS n FROM repo_worktree').get()).toEqual({ n: 0 })
  })
})

describe('parseNumstat', () => {
  it('sums text files, counts binary as 0 lines, handles empty', () => {
    expect(parseNumstat('3\t1\ta.txt\0-\t-\timg.png\00\t2\tb.txt\0')).toEqual({ files: 3, added: 3, removed: 3 })
    expect(parseNumstat('')).toEqual({ files: 0, added: 0, removed: 0 })
  })
})

describe('diffStat', () => {
  it('zeros on a clean repo', async () => {
    expect(await go(diffStat(mk().repo))).toEqual({ files: 0, added: 0, removed: 0, untracked: 0 })
  })
  it('counts modified, staged and untracked', async () => {
    const { repo } = mk()
    writeFileSync(join(repo, 'a.txt'), 'x\ny\n')
    writeFileSync(join(repo, 'b.txt'), '1\n2\n'); git(repo, 'add', 'b.txt')
    writeFileSync(join(repo, 'c.txt'), 'untracked\n')
    // a: -1 line ('a' no newline) +2; b: +2
    expect(await go(diffStat(repo))).toEqual({ files: 3, added: 4, removed: 1, untracked: 1 })
  })
  it('undefined for non-repo and repo without commits', async () => {
    const { dir } = mk()
    expect(await go(diffStat(dir))).toBeUndefined()
    const empty = join(dir, 'empty')
    execFileSync('git', ['init', '-q', empty])
    expect(await go(diffStat(empty))).toBeUndefined()
  })
})

describe('numstatFiles', () => {
  it('reads path, flags binary, handles empty', () => {
    expect(numstatFiles('3\t1\ta.txt\0-\t-\timg.png\00\t2\tdir/b.txt\0')).toEqual([
      { path: 'a.txt', added: 3, removed: 1 },
      { path: 'img.png', added: 0, removed: 0, binary: true },
      { path: 'dir/b.txt', added: 0, removed: 2 },
    ])
    expect(numstatFiles('')).toEqual([])
  })
})

describe('diffFiles', () => {
  it('lists modified, staged and untracked sorted by path', async () => {
    const { repo } = mk()
    writeFileSync(join(repo, 'a.txt'), 'x\ny\n')
    writeFileSync(join(repo, 'b.txt'), '1\n2\n'); git(repo, 'add', 'b.txt')
    writeFileSync(join(repo, 'c.txt'), 'untracked\n')
    expect(await go(diffFiles(repo))).toEqual([
      { path: 'a.txt', added: 2, removed: 1 },
      { path: 'b.txt', added: 2, removed: 0 },
      { path: 'c.txt', added: 0, removed: 0, untracked: true },
    ])
  })
  it('undefined for non-repo', async () => {
    expect(await go(diffFiles(mk().dir))).toBeUndefined()
  })
})

/** Repo with a bare `origin` (pushed, upstream set) and a second clone `other` for remote-side commits. */
const mkRemote = () => {
  const { dir, repo } = mk()
  const bare = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  for (const [k, v] of [['commit.gpgsign', 'false'], ['user.name', 't'], ['user.email', 't@t']]) git(repo, 'config', k!, v!)
  git(repo, 'remote', 'add', 'origin', bare)
  git(repo, 'push', '-q', '-u', 'origin', 'main')
  const other = join(dir, 'other')
  execFileSync('git', ['clone', '-q', bare, other])
  for (const [k, v] of [['commit.gpgsign', 'false'], ['user.name', 't'], ['user.email', 't@t']]) git(other, 'config', k!, v!)
  const commit = (cwd: string, file: string, text: string) => {
    writeFileSync(join(cwd, file), text); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', file)
  }
  return { dir, repo, bare, other, commit }
}

const script = (dir: string, body: string) => {
  const p = join(dir, 'creds.sh')
  writeFileSync(p, `#!/bin/sh\n${body}\n`); chmodSync(p, 0o755)
  return p
}

describe('ahead/behind', () => {
  it('omitted without upstream', async () => {
    expect(await go(diffStat(mk().repo))).toEqual({ files: 0, added: 0, removed: 0, untracked: 0 })
  })
  it('counts ahead and behind', async () => {
    const { repo, other, commit } = mkRemote()
    commit(repo, 'l.txt', '1'); commit(other, 'r1.txt', '1'); commit(other, 'r2.txt', '1')
    git(other, 'push', '-q'); git(repo, 'fetch', '-q')
    expect(await go(diffStat(repo))).toMatchObject({ ahead: 1, behind: 2 })
  })
})

describe('fetchAll', () => {
  it('fetches and ignores failures', async () => {
    const { repo, other, commit, dir } = mkRemote()
    commit(other, 'r.txt', '1'); git(other, 'push', '-q')
    await go(fetchAll([repo, dir]))
    expect(await go(diffStat(repo))).toMatchObject({ ahead: 0, behind: 1 })
  })
})

describe('syncRepo', () => {
  it('fast-forwards when behind', async () => {
    const { repo, other, commit } = mkRemote()
    commit(other, 'r.txt', '1'); git(other, 'push', '-q')
    expect(await go(syncRepo(repo, undefined))).toEqual({ pulled: 1, pushed: 0 })
    expect(existsSync(join(repo, 'r.txt'))).toBe(true)
  })
  it('pushes when ahead', async () => {
    const { repo, bare, commit } = mkRemote()
    commit(repo, 'l.txt', '1')
    expect(await go(syncRepo(repo, undefined))).toEqual({ pulled: 0, pushed: 1 })
    expect(gitc(bare, 'log', '--format=%s', '-1', 'main')).toBe('l.txt')
  })
  it('rebases a diverged branch then pushes', async () => {
    const { repo, bare, other, commit } = mkRemote()
    commit(repo, 'l.txt', '1'); commit(other, 'r.txt', '1'); git(other, 'push', '-q')
    expect(await go(syncRepo(repo, undefined))).toEqual({ pulled: 1, pushed: 1 })
    expect(gitc(bare, 'log', '--format=%s', 'main')).toBe('l.txt\nr.txt\ninit')
  })
  it('aborts a conflicting rebase and keeps the local commit', async () => {
    const { repo, other, commit } = mkRemote()
    commit(repo, 'a.txt', 'local'); commit(other, 'a.txt', 'remote'); git(other, 'push', '-q')
    expect((await bad(syncRepo(repo, undefined))).message).toBeTruthy()
    expect(existsSync(join(repo, '.git/rebase-merge')) || existsSync(join(repo, '.git/rebase-apply'))).toBe(false)
    expect(gitc(repo, 'log', '--format=%s', '-1')).toBe('a.txt')
    expect(gitc(repo, 'status', '--porcelain')).toBe('')
  })
  it('400 without upstream and when detached', async () => {
    expect((await bad(syncRepo(mk().repo, undefined))).message).toBe('No upstream branch')
    const { repo } = mkRemote()
    git(repo, 'checkout', '-q', '--detach')
    expect((await bad(syncRepo(repo, undefined))).message).toBe('Detached HEAD')
  })
  it('second concurrent sync gets 409', async () => {
    const { repo } = mkRemote()
    const [a, b] = await Promise.all([
      Effect.runPromise(Effect.result(syncRepo(repo, undefined))),
      Effect.runPromise(Effect.result(syncRepo(repo, undefined))),
    ])
    const fails = [a, b].filter((r) => r._tag === 'Failure').map((r: any) => r.failure)
    expect(fails.map((f) => f._tag)).toEqual(['Conflict'])
    expect(fails[0].message).toBe('Sync already running')
  })
  it('failing creds check => 400 with its message', async () => {
    const { repo, dir } = mkRemote()
    const m = (await bad(syncRepo(repo, script(dir, 'echo "GPG locked." >&2; exit 1')))).message
    expect(m).toBe('GPG locked. Unlock your credentials, then retry.')
    await go(syncRepo(repo, script(dir, 'exit 0')))
  })
})
