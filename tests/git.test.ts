import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeProjects } from '../server/services/Projects'
import { addWorktree, checkBranch, diffFiles, diffStat, fetchAll, GitExec, isMerged, isWorktreeOf, listWorktrees, mainBranch, numstatFiles, parseNumstat, parseWorktrees, syncRepo } from '../server/utils/git'
import { fakeGit } from './fake-git'

const fake = () => {
  const g = fakeGit()
  const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(Effect.provideService(e, GitExec, g.exec))
  const bad = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(Effect.provideService(e, GitExec, g.exec)))) as any
  return { g, go, bad }
}
const ok = (out = '') => ({ out })
const fail = (err = 'boom') => ({ ok: false, err })
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'git-')))

describe('mainBranch', () => {
  it('reads the first block; detached; undefined for empty/bare', () => {
    expect(mainBranch('worktree /r\nHEAD a\nbranch refs/heads/feat/x\n\nworktree /w\nbranch refs/heads/o\n')).toBe('feat/x')
    expect(mainBranch('worktree /r\nHEAD a\ndetached\n')).toBe('detached')
    expect(mainBranch('')).toBeUndefined()
    expect(mainBranch('worktree /r.git\nbare\n')).toBeUndefined()
  })
})

describe('parseWorktrees', () => {
  it('skips main and bare, reads branch or detached', () => {
    const out = 'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w1\nHEAD abc\nbranch refs/heads/feat/x\n\nworktree /w2\nHEAD abc\ndetached\n\nworktree /b\nbare\n'
    expect(parseWorktrees(out)).toEqual([{ path: '/w1', branch: 'feat/x' }, { path: '/w2', branch: 'detached' }])
  })
})

describe('checkBranch', () => {
  it('rejects early without calling git', async () => {
    const { g, bad } = fake()
    for (const b of ['-x', '', '  ']) expect((await bad(checkBranch('/r', b))).message).toBe('Invalid branch name')
    expect(g.calls).toEqual([])
  })
  it('accepts valid, rejects invalid and existing', async () => {
    const { g, go, bad } = fake()
    g.branches.add('main')
    await go(checkBranch('/r', 'feat/x'))
    for (const b of ['a..b', 'x.lock', 'a b']) expect((await bad(checkBranch('/r', b))).message).toBe('Invalid branch name')
    expect((await bad(checkBranch('/r', 'main'))).message).toBe('Branch main already exists')
    expect(g.calls.at(-1)!.args).toEqual(['-C', '/r', 'rev-parse', '--verify', '--quiet', 'refs/heads/main'])
  })
})

describe('addWorktree', () => {
  it('runs worktree add from HEAD; lists and matches it', async () => {
    const { g, go, bad } = fake()
    const dir = tmp(); const wt = join(dir, 'wt', 'feat')
    await go(addWorktree('/r', wt, 'feat'))
    expect(g.calls[0]!.args).toEqual(['-C', '/r', 'worktree', 'add', '-b', 'feat', wt, 'HEAD'])
    expect(await go(listWorktrees('/r'))).toEqual({ main: 'main', list: [{ path: wt, branch: 'feat' }] })
    expect(await go(isWorktreeOf('/r', wt, 'feat'))).toBe(true)
    expect(await go(isWorktreeOf('/r', wt, 'other'))).toBe(false)
    expect((await bad(addWorktree('/r', join(dir, 'w2'), 'feat'))).message).toMatch(/feat/)
  })
  it("stderr becomes the BadRequest message; list failure is a BadRequest", async () => {
    const { g, bad } = fake()
    g.on('worktree add', fail('fatal: nope')); g.on('worktree list', fail(''))
    expect((await bad(addWorktree('/r', join(tmp(), 'x'), 'b'))).message).toBe('fatal: nope')
    expect((await bad(listWorktrees('/r'))).message).toBe('git worktree list failed')
  })
})

describe('Projects worktrees', () => {
  it('byCwd resolves worktrees; removed ones stay listed as missing', async () => {
    const dir = tmp(); const repo = join(dir, 'repo'); const wt = join(dir, 'wt')
    const { g, go } = fake()
    mkdirSync(repo); g.repos.add(repo)
    const raw = new DatabaseSync(':memory:'); migrate(raw); migrate(raw)
    const p = makeProjects(makeDb(raw), dir, g.exec)
    const proj = await go(p.create('x')); await go(p.addRepo(proj.id, repo))
    await go(addWorktree(repo, wt, 'feat'))
    const h = await go(p.byCwd(wt))
    expect([h?.project.id, h?.repo, h?.branch]).toEqual([proj.id, repo, 'feat'])
    await go(Effect.sync(() => { g.worktrees.length = 0; rmSync(wt, { recursive: true }) }))
    const p2 = makeProjects(makeDb(raw), dir, g.exec) // fresh cache
    expect((await go(p2.cwds())).filter((c) => c.repo)).toEqual([
      { cwd: repo, repo, head: 'main', projectId: proj.id },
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

const NUMSTAT = '1\t0\ta.txt\0-\t-\timg.bin\0'
const stats = (g: ReturnType<typeof fakeGit>, o: { diff?: string; others?: string; counts?: string } = {}) => {
  g.on('diff HEAD', ok(o.diff ?? '')); g.on('ls-files', ok(o.others ?? ''))
  g.on('rev-list', o.counts ? ok(o.counts) : fail('fatal: no upstream configured'))
}

describe('diffStat', () => {
  it('zeros on a clean repo; omits ahead/behind without upstream', async () => {
    const { g, go } = fake(); stats(g)
    expect(await go(diffStat('/r'))).toEqual({ files: 0, added: 0, removed: 0, untracked: 0 })
  })
  it('counts tracked and untracked from -z output', async () => {
    const { g, go } = fake(); stats(g, { diff: NUMSTAT, others: 'u.txt\0' })
    expect(await go(diffStat('/r'))).toEqual({ files: 3, added: 1, removed: 0, untracked: 1 })
    expect(g.calls[0]!.args).toEqual(['--no-optional-locks', '-C', '/r', 'diff', 'HEAD', '--numstat', '-z', '--no-renames'])
  })
  it('ahead/behind from rev-list (behind first)', async () => {
    const { g, go } = fake(); stats(g, { counts: '2\t1\n' })
    expect(await go(diffStat('/r'))).toMatchObject({ ahead: 1, behind: 2 })
    expect(g.calls.find((c) => c.args.includes('rev-list'))!.args).toEqual(['--no-optional-locks', '-C', '/r', 'rev-list', '--left-right', '--count', '@{upstream}...HEAD'])
  })
  it('undefined when diff or ls-files fails', async () => {
    const a = fake(); a.g.on('diff HEAD', fail()); a.g.on('ls-files', ok()); a.g.on('rev-list', ok('0\t0'))
    expect(await a.go(diffStat('/r'))).toBeUndefined()
    const b = fake(); b.g.on('diff HEAD', ok()); b.g.on('ls-files', fail()); b.g.on('rev-list', ok('0\t0'))
    expect(await b.go(diffStat('/r'))).toBeUndefined()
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
  it('lists tracked and untracked sorted by path', async () => {
    const { g, go } = fake(); stats(g, { diff: NUMSTAT, others: 'b.txt\0' })
    expect(await go(diffFiles('/r'))).toEqual([
      { path: 'a.txt', added: 1, removed: 0 },
      { path: 'b.txt', added: 0, removed: 0, untracked: true },
      { path: 'img.bin', added: 0, removed: 0, binary: true },
    ])
  })
  it('undefined on git failure', async () => {
    const { g, go } = fake(); g.on('diff HEAD', fail()); g.on('ls-files', ok()); g.on('rev-list', fail())
    expect(await go(diffFiles('/r'))).toBeUndefined()
  })
})

describe('isMerged', () => {
  it('skips git when base/branch unusable', async () => {
    const { g, go } = fake()
    for (const [b, base] of [['f', undefined], ['f', 'detached'], ['f', 'f'], ['detached', 'main']] as const)
      expect(await go(isMerged('/w', b, base))).toBe(false)
    expect(g.calls).toEqual([])
  })
  it('false when not an ancestor (one call)', async () => {
    const { g, go } = fake(); g.on('merge-base', fail())
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(false)
    expect(g.calls).toHaveLength(1)
  })
  it('needs reflog > 1 entry', async () => {
    const { g, go } = fake(); g.on('merge-base', ok()); g.on('reflog', ok('a\n'), ok('a\nb\n'))
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(false)
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(true)
    expect(g.calls[0]!.args).toEqual(['--no-optional-locks', '-C', '/w', 'merge-base', '--is-ancestor', 'HEAD', 'refs/heads/main'])
    expect(g.calls[1]!.args).toEqual(['--no-optional-locks', '-C', '/w', 'reflog', 'show', '--format=%H', 'refs/heads/f'])
  })
})

describe('fetchAll', () => {
  it('fetches each cwd non-interactively and ignores failures', async () => {
    const { g, go } = fake()
    g.on('fetch', fail('x'), ok())
    await go(fetchAll(['/a', '/b']))
    expect(g.calls.map((c) => c.args)).toEqual([['-C', '/a', 'fetch', '--quiet'], ['-C', '/b', 'fetch', '--quiet']])
    expect(g.calls[0]!.env).toEqual({ GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', GCM_INTERACTIVE: 'never' })
  })
})

describe('syncRepo', () => {
  const setup = (counts: string[], extra: (g: ReturnType<typeof fakeGit>) => void = () => {}) => {
    const t = fake()
    t.g.on('symbolic-ref', ok('refs/heads/main')); t.g.on('rev-parse --abbrev-ref', ok('origin/main'))
    t.g.on('fetch', ok()); t.g.on('rev-list', ...counts.map(ok)); t.g.on('pull', ok()); t.g.on('push', ok())
    extra(t.g)
    return t
  }
  it('creds failure => its message, no git call', async () => {
    const { g, bad } = setup([]); g.on('/creds', fail('GPG locked.'))
    expect((await bad(syncRepo('/r', '/creds'))).message).toBe('GPG locked. Unlock your credentials, then retry.')
    expect(g.calls.map((c) => c.cmd)).toEqual(['/creds'])
  })
  it('redacts credentials in URLs', async () => {
    const { g, bad } = setup([], (g) => g.on('fetch', fail('fatal: https://user:tok@host/x.git denied')))
    expect((await bad(syncRepo('/r', undefined))).message).toBe('fatal: https://***@host/x.git denied')
    expect(g.keys()).toEqual(['symbolic-ref -q HEAD', 'rev-parse --abbrev-ref @{u}', 'fetch'])
  })
  it('Detached HEAD / No upstream', async () => {
    const a = setup([], (g) => g.on('symbolic-ref', fail()))
    expect((await a.bad(syncRepo('/r', undefined))).message).toBe('Detached HEAD')
    const b = setup([], (g) => g.on('rev-parse --abbrev-ref', fail()))
    expect((await b.bad(syncRepo('/r', undefined))).message).toBe('No upstream branch')
    expect(b.g.keys()).toEqual(['symbolic-ref -q HEAD', 'rev-parse --abbrev-ref @{u}'])
  })
  it('behind => pull --rebase only', async () => {
    const { g, go } = setup(['1\t0', '0\t0'])
    expect(await go(syncRepo('/r', undefined))).toEqual({ pulled: 1, pushed: 0 })
    expect(g.keys().filter((k) => /^(pull|push)/.test(k))).toEqual(['pull --rebase'])
  })
  it('ahead => push only', async () => {
    const { g, go } = setup(['0\t1'])
    expect(await go(syncRepo('/r', undefined))).toEqual({ pulled: 0, pushed: 1 })
    expect(g.keys()).toEqual(['symbolic-ref -q HEAD', 'rev-parse --abbrev-ref @{u}', 'fetch', 'rev-list --left-right --count @{upstream}...HEAD', 'rev-list --left-right --count @{upstream}...HEAD', 'push'])
  })
  it('diverged => pull then push', async () => {
    const { g, go } = setup(['1\t1', '0\t1'])
    expect(await go(syncRepo('/r', undefined))).toEqual({ pulled: 1, pushed: 1 })
    expect(g.keys().filter((k) => /^(pull|push)/.test(k))).toEqual(['pull --rebase', 'push'])
  })
  it('failed pull with a rebase in progress => rebase --abort', async () => {
    const dir = tmp()
    const { g, bad } = setup(['1\t1'], (g) => { g.on('pull', fail('CONFLICT')); g.on('rev-parse --git-path', ok(dir)) })
    expect((await bad(syncRepo('/r', undefined))).message).toBe('CONFLICT')
    expect(g.keys().slice(-2)).toEqual(['rev-parse --git-path rebase-merge', 'rebase --abort'])
  })
  it('failed pull without a rebase dir => no abort', async () => {
    const { g, bad } = setup(['1\t1'], (g) => { g.on('pull', fail('offline')); g.on('rev-parse --git-path', ok('/nonexistent-rebase')) })
    await bad(syncRepo('/r', undefined))
    expect(g.keys()).not.toContain('rebase --abort')
  })
  it('killed => timed out', async () => {
    const { bad } = setup(['0\t1'], (g) => g.on('push', { ok: false, killed: true }))
    expect((await bad(syncRepo('/r', undefined))).message).toBe('git push timed out')
  })
  it('second concurrent sync gets 409', async () => {
    const { g } = setup(['0\t0'], (g) => g.on('fetch', { delay: 30 }))
    const [a, b] = await Promise.all([Effect.runPromise(Effect.result(Effect.provideService(syncRepo('/r', undefined), GitExec, g.exec))), Effect.runPromise(Effect.result(Effect.provideService(syncRepo('/r', undefined), GitExec, g.exec)))])
    const fails = [a, b].filter((r) => r._tag === 'Failure').map((r: any) => r.failure)
    expect(fails.map((f) => f._tag)).toEqual(['Conflict'])
    expect(fails[0].message).toBe('Sync already running')
  })
})
