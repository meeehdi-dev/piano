import { Effect } from 'effect'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeProjects } from '../server/services/Projects'
import { addWorktree, checkBranch, isWorktreeOf, listWorktrees, parseWorktrees } from '../server/utils/git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const bad = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env })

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
