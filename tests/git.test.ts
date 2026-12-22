import { DETACHED } from '../shared/types/project'
import { Effect } from 'effect'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addWorktree,
  checkBranch,
  commitFiles,
  diffFiles,
  diffStat,
  fetchAll,
  fileDiff,
  GitExec,
  isMerged,
  isWorktreeOf,
  listBranches,
  listWorktrees,
  mainBranch,
  numstatFiles,
  parseNumstat,
  parseWorktrees,
  recentCommits,
  switchBranch,
  syncBranch,
} from '../server/utils/git'
import { fakeGit } from './fake-git'

const fake = () => {
  const g = fakeGit()
  const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(Effect.provideService(e, GitExec, g.exec))
  const bad = async <A, E>(e: Effect.Effect<A, E>) =>
    (await Effect.runPromise(Effect.flip(Effect.provideService(e, GitExec, g.exec)))) as any
  return { g, go, bad }
}
const ok = (out = '') => ({ out })
const fail = (err = 'boom') => ({ ok: false, err })
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'git-')))

describe('mainBranch', () => {
  it('reads the first block; detached; undefined for empty/bare', () => {
    expect(mainBranch('worktree /r\nHEAD a\nbranch refs/heads/feat/x\n\nworktree /w\nbranch refs/heads/o\n')).toEqual({
      branch: 'feat/x',
    })
    expect(mainBranch('worktree /r\nHEAD abcdef0123\ndetached\n')).toEqual({ branch: DETACHED, sha: 'abcdef0' })
    expect(mainBranch('')).toBeUndefined()
    expect(mainBranch('worktree /r.git\nbare\n')).toBeUndefined()
  })
})

describe('parseWorktrees', () => {
  it('skips main and bare, reads branch or detached', () => {
    const out =
      'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w1\nHEAD abc\nbranch refs/heads/feat/x\n\nworktree /w2\nHEAD abc\ndetached\n\nworktree /b\nbare\n'
    expect(parseWorktrees(out)).toEqual([
      { path: '/w1', branch: 'feat/x' },
      { path: '/w2', branch: DETACHED, sha: 'abc' },
    ])
  })
  it('a branch named detached is a normal branch; prunable sets the flag', () => {
    const out =
      'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w1\nHEAD abcdef0123\nbranch refs/heads/detached\n\nworktree /w2\nHEAD abc\ndetached\nprunable gitdir file points to non-existent location\n'
    expect(parseWorktrees(out)).toEqual([
      { path: '/w1', branch: 'detached' },
      { path: '/w2', branch: DETACHED, sha: 'abc', prunable: true },
    ])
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
    for (const b of ['a..b', 'x.lock', 'a b'])
      expect((await bad(checkBranch('/r', b))).message).toBe('Invalid branch name')
    expect((await bad(checkBranch('/r', 'main'))).message).toBe('Branch main already exists')
    expect(g.calls.at(-1)!.args).toEqual(['-C', '/r', 'rev-parse', '--verify', '--quiet', 'refs/heads/main'])
  })
})

describe('addWorktree', () => {
  it('runs worktree add from HEAD; lists and matches it', async () => {
    const { g, go, bad } = fake()
    const dir = tmp()
    const wt = join(dir, 'wt', 'feat')
    await go(addWorktree('/r', wt, 'feat'))
    expect(g.calls[0]!.args).toEqual(['-C', '/r', 'worktree', 'add', '-b', 'feat', wt, 'HEAD'])
    expect(await go(listWorktrees('/r'))).toEqual({ main: 'main', list: [{ path: wt, branch: 'feat' }] })
    expect(await go(isWorktreeOf('/r', wt, 'feat'))).toBe(true)
    expect(await go(isWorktreeOf('/r', wt, 'other'))).toBe(false)
    expect((await bad(addWorktree('/r', join(dir, 'w2'), 'feat'))).message).toMatch(/feat/)
  })
  it('stderr becomes the BadRequest message; list failure is a BadRequest', async () => {
    const { g, bad } = fake()
    g.on('worktree add', fail('fatal: nope'))
    g.on('worktree list', fail(''))
    expect((await bad(addWorktree('/r', join(tmp(), 'x'), 'b'))).message).toBe('fatal: nope')
    expect((await bad(listWorktrees('/r'))).message).toBe('git worktree list failed')
  })
})

describe('parseNumstat', () => {
  it('sums text files, counts binary as 0 lines, handles empty', () => {
    expect(parseNumstat('3\t1\ta.txt\0-\t-\timg.png\x000\t2\tb.txt\0')).toEqual({ files: 3, added: 3, removed: 3 })
    expect(parseNumstat('')).toEqual({ files: 0, added: 0, removed: 0 })
  })
})

const NUMSTAT = '1\t0\ta.txt\0-\t-\timg.bin\0'
const stats = (g: ReturnType<typeof fakeGit>, o: { diff?: string; others?: string; counts?: string } = {}) => {
  g.on('diff HEAD', ok(o.diff ?? ''))
  g.on('ls-files', ok(o.others ?? ''))
  g.on('rev-list', o.counts ? ok(o.counts) : fail('fatal: no upstream configured'))
}

describe('diffStat', () => {
  it('zeros on a clean repo; omits ahead/behind without upstream', async () => {
    const { g, go } = fake()
    stats(g)
    expect(await go(diffStat('/r'))).toEqual({ files: 0, added: 0, removed: 0, untracked: 0 })
  })
  it('counts tracked and untracked from -z output', async () => {
    const { g, go } = fake()
    stats(g, { diff: NUMSTAT, others: 'u.txt\0' })
    expect(await go(diffStat('/r'))).toEqual({ files: 3, added: 1, removed: 0, untracked: 1 })
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'diff',
      'HEAD',
      '--numstat',
      '-z',
      '--no-renames',
    ])
  })
  it('ahead/behind from rev-list (behind first)', async () => {
    const { g, go } = fake()
    stats(g, { counts: '2\t1\n' })
    expect(await go(diffStat('/r'))).toMatchObject({ ahead: 1, behind: 2 })
    expect(g.calls.find((c) => c.args.includes('rev-list'))!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'rev-list',
      '--left-right',
      '--count',
      '@{upstream}...HEAD',
    ])
  })
  it('undefined when diff or ls-files fails', async () => {
    const a = fake()
    a.g.on('diff HEAD', fail())
    a.g.on('ls-files', ok())
    a.g.on('rev-list', ok('0\t0'))
    expect(await a.go(diffStat('/r'))).toBeUndefined()
    const b = fake()
    b.g.on('diff HEAD', ok())
    b.g.on('ls-files', fail())
    b.g.on('rev-list', ok('0\t0'))
    expect(await b.go(diffStat('/r'))).toBeUndefined()
  })
})

describe('numstatFiles', () => {
  it('reads path, flags binary, handles empty', () => {
    expect(numstatFiles('3\t1\ta.txt\0-\t-\timg.png\x000\t2\tdir/b.txt\0')).toEqual([
      { path: 'a.txt', added: 3, removed: 1 },
      { path: 'img.png', added: 0, removed: 0, binary: true },
      { path: 'dir/b.txt', added: 0, removed: 2 },
    ])
    expect(numstatFiles('')).toEqual([])
  })
})

describe('diffFiles', () => {
  it('lists tracked and untracked sorted by path', async () => {
    const { g, go } = fake()
    stats(g, { diff: NUMSTAT, others: 'b.txt\0' })
    expect(await go(diffFiles('/r'))).toEqual([
      { path: 'a.txt', added: 1, removed: 0 },
      { path: 'b.txt', added: 0, removed: 0, untracked: true },
      { path: 'img.bin', added: 0, removed: 0, binary: true },
    ])
  })
  it('undefined on git failure', async () => {
    const { g, go } = fake()
    g.on('diff HEAD', fail())
    g.on('ls-files', ok())
    g.on('rev-list', fail())
    expect(await go(diffFiles('/r'))).toBeUndefined()
  })
})

describe('commitFiles', () => {
  it('runs show --numstat for the sha; parses and sorts', async () => {
    const { g, go } = fake()
    g.on('show', ok('1\t0\tb.txt\0-\t-\ta.bin\0'))
    expect(await go(commitFiles('/r', 'abc1234'))).toEqual([
      { path: 'a.bin', added: 0, removed: 0, binary: true },
      { path: 'b.txt', added: 1, removed: 0 },
    ])
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'show',
      '--format=',
      '--numstat',
      '-z',
      '--no-renames',
      'abc1234',
      '--',
    ])
  })
  it('undefined on git failure', async () => {
    const { g, go } = fake()
    g.on('show', fail())
    expect(await go(commitFiles('/r', 'abc1234'))).toBeUndefined()
  })
  it('invalid sha: undefined, git never called', async () => {
    const { g, go } = fake()
    for (const s of ['--output=x', 'HEAD']) expect(await go(commitFiles('/r', s))).toBeUndefined()
    expect(g.calls).toEqual([])
  })
})

describe('fileDiff', () => {
  it('with sha sends show args', async () => {
    const { g, go } = fake()
    g.on('show', ok('d'))
    expect(await go(fileDiff('/r', { path: 'a.txt', added: 1, removed: 0 }, 'abc1234'))).toBe('d')
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'show',
      '--format=',
      '--no-color',
      '--no-ext-diff',
      '--no-renames',
      'abc1234',
      '--',
      'a.txt',
    ])
  })
  it('without sha still diffs against HEAD', async () => {
    const { g, go } = fake()
    g.on('diff', ok('d'))
    await go(fileDiff('/r', { path: 'a.txt', added: 1, removed: 0 }))
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'diff',
      '--no-color',
      '--no-ext-diff',
      'HEAD',
      '--',
      'a.txt',
    ])
  })
})

describe('recentCommits', () => {
  const range = (r: string) => [
    '--no-optional-locks',
    '-C',
    '/r',
    'log',
    '-n',
    '10',
    '--no-color',
    '--no-show-signature',
    '--format=%h%x1f%ct%x1f%an%x1f%s',
    r,
    '--',
  ]
  it('parses records; at is ms; subject keeps tabs/spaces', async () => {
    const { g, go } = fake()
    g.on('log', ok('abc123\x1f1700000000\x1fAda L\x1ffix:\tthe  thing\ndef456\x1f1700000100\x1fBob\x1fsecond\n'))
    expect(await go(recentCommits('/r', 'ahead'))).toEqual([
      { sha: 'abc123', subject: 'fix:\tthe  thing', author: 'Ada L', at: 1700000000000 },
      { sha: 'def456', subject: 'second', author: 'Bob', at: 1700000100000 },
    ])
  })
  it('uses the upstream range for the main checkout, main-worktree/HEAD for worktrees, HEAD..upstream for behind', async () => {
    const { g, go } = fake()
    g.on('log', ok())
    await go(recentCommits('/r', 'ahead'))
    await go(recentCommits('/r', 'worktree'))
    await go(recentCommits('/r', 'behind'))
    expect(g.calls[0]!.args).toEqual(range('@{upstream}..HEAD'))
    expect(g.calls[1]!.args).toEqual(range('main-worktree/HEAD..HEAD'))
    expect(g.calls[2]!.args).toEqual(range('HEAD..@{upstream}'))
  })
  it('[] on empty output, undefined on failure', async () => {
    const a = fake()
    a.g.on('log', ok())
    expect(await a.go(recentCommits('/r', 'ahead'))).toEqual([])
    const b = fake()
    b.g.on('log', fail())
    expect(await b.go(recentCommits('/r', 'ahead'))).toBeUndefined()
  })
})

describe('isMerged', () => {
  it('skips git when base/branch unusable', async () => {
    const { g, go } = fake()
    for (const [b, base] of [
      ['f', undefined],
      ['f', DETACHED],
      ['f', 'f'],
    ] as const)
      expect(await go(isMerged('/w', b, base))).toBe(false)
    expect(g.calls).toEqual([])
  })
  it('detached: merged only when no commit is unreachable from refs', async () => {
    const { g, go } = fake()
    g.on('rev-list', ok('0\n'), ok('2\n'), fail())
    expect(await go(isMerged('/w', DETACHED, 'main'))).toBe(true)
    expect(await go(isMerged('/w', DETACHED, undefined))).toBe(false)
    expect(await go(isMerged('/w', DETACHED, 'main'))).toBe(false)
    expect(g.keys().every((k) => k === 'rev-list --count HEAD --not --branches --tags --remotes')).toBe(true)
  })
  it('a real branch named detached takes the merge-base path', async () => {
    const { g, go } = fake()
    g.on('merge-base', { ok: false })
    expect(await go(isMerged('/w', 'detached', 'main'))).toBe(false)
    expect(g.keys()).toEqual(['merge-base --is-ancestor HEAD refs/heads/main'])
  })
  it('false when not an ancestor (one call)', async () => {
    const { g, go } = fake()
    g.on('merge-base', fail())
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(false)
    expect(g.calls).toHaveLength(1)
  })
  it('needs reflog > 1 entry', async () => {
    const { g, go } = fake()
    g.on('merge-base', ok())
    g.on('reflog', ok('a\n'), ok('a\nb\n'))
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(false)
    expect(await go(isMerged('/w', 'f', 'main'))).toBe(true)
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/w',
      'merge-base',
      '--is-ancestor',
      'HEAD',
      'refs/heads/main',
    ])
    expect(g.calls[1]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/w',
      'reflog',
      'show',
      '--format=%H',
      'refs/heads/f',
    ])
  })
})

describe('fetchAll', () => {
  it('fetches each cwd non-interactively and ignores failures', async () => {
    const { g, go } = fake()
    g.on('fetch', fail('x'), ok())
    await go(fetchAll(['/a', '/b']))
    expect(g.calls.map((c) => c.args)).toEqual([
      ['-C', '/a', 'fetch', '--quiet'],
      ['-C', '/b', 'fetch', '--quiet'],
    ])
    expect(g.calls[0]!.env).toEqual({
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      GCM_INTERACTIVE: 'never',
    })
  })
})

describe('syncBranch', () => {
  const env = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
    GCM_INTERACTIVE: 'never',
    GIT_EDITOR: 'true',
  }
  it('runs push and pull non-interactively', async () => {
    const { g, go } = fake()
    g.on('push', ok())
    g.on('pull', ok())
    await go(syncBranch('/r', 'push'))
    await go(syncBranch('/r', 'pull'))
    const sync = g.calls.filter((c) => c.args.includes('push') || c.args.includes('pull'))
    expect(sync.map((c) => c.args)).toEqual([
      ['-C', '/r', 'push'],
      ['-C', '/r', 'pull', '--no-edit'],
    ])
    expect(sync.every((c) => JSON.stringify(c.env) === JSON.stringify(env))).toBe(true)
  })
  it('stderr becomes the BadRequest message; empty stderr gets a default', async () => {
    const { g, bad } = fake()
    g.on('push', fail('rejected'), fail(''))
    expect((await bad(syncBranch('/r', 'push'))).message).toBe('rejected')
    expect((await bad(syncBranch('/r', 'push'))).message).toBe('git push failed')
    expect(g.keys()).toEqual(['push', 'push'])
  })
  it('aborts a failed pull only when a rebase or merge is in progress', async () => {
    const { g, bad } = fake()
    g.on('pull', fail('conflict'))
    g.on('rev-parse', fail(''))
    expect((await bad(syncBranch('/r', 'pull'))).message).toBe('conflict')
    expect(g.keys().some((k) => k.includes('abort'))).toBe(false)
    // first call is the pre-pull check (clean), the next one sees state the pull left behind
    g.on('rev-parse --verify --quiet REBASE_HEAD', fail(''), ok())
    g.on('rebase', ok())
    await bad(syncBranch('/r', 'pull'))
    expect(g.keys().at(-1)).toBe('rebase --abort')
    g.on('rev-parse --verify --quiet REBASE_HEAD', fail(''))
    g.on('rev-parse --verify --quiet MERGE_HEAD', fail(''), ok())
    g.on('merge', ok())
    await bad(syncBranch('/r', 'pull'))
    expect(g.keys().at(-1)).toBe('merge --abort')
  })
  it('refuses a pull while a merge or rebase is already in progress', async () => {
    const { g, bad } = fake()
    g.on('rev-parse', fail(''))
    g.on('rev-parse --verify --quiet MERGE_HEAD', ok())
    expect((await bad(syncBranch('/r', 'pull'))).message).toBe('A merge or rebase is in progress.')
    expect(g.keys().some((k) => k.startsWith('pull') || k.includes('abort'))).toBe(false)
  })
})

describe('listBranches / switchBranch', () => {
  const rows = 'main\0*\0/r\nfeat/x\0 \0\nwt\0 \0/w\n'
  /** Clean tree on a branch; `over` replaces answers. */
  const clean = (over: Record<string, { ok?: boolean; out?: string; err?: string }> = {}) => {
    const f = fake()
    const answers = { 'for-each-ref': ok(rows), 'diff HEAD': ok(), 'ls-files': ok(), switch: ok(), ...over }
    for (const [k, a] of Object.entries(answers)) f.g.on(k, a)
    const switched = () => f.g.calls.filter((c) => c.args.includes('switch'))
    return { ...f, switched }
  }

  it('reads the current, worktree and feat/x rows; a git failure gives undefined', async () => {
    const { g, go } = clean()
    expect(await go(listBranches('/r'))).toEqual([
      { name: 'main', current: true },
      { name: 'feat/x' },
      { name: 'wt', worktree: true },
    ])
    expect(g.calls[0]!.args).toEqual([
      '--no-optional-locks',
      '-C',
      '/r',
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:lstrip=2)%00%(HEAD)%00%(worktreepath)',
      'refs/heads',
    ])
    g.on('for-each-ref', fail())
    expect(await go(listBranches('/r'))).toBeUndefined()
  })

  it('switches with the exact arguments', async () => {
    const { go, switched } = clean()
    await go(switchBranch('/r', 'feat/x'))
    expect(switched().map((c) => c.args)).toEqual([
      ['-C', '/r', 'switch', '--no-guess', '--no-overwrite-ignore', 'feat/x'],
    ])
    expect(switched()[0]!.env).toMatchObject({ GIT_TERMINAL_PROMPT: '0' })
  })

  it.each([
    ['an option', '-x', {}],
    ['a non-string', 42, {}],
    ['an unknown name', 'nope', {}],
    ['the current branch', 'main', {}],
    ['a worktree branch', 'wt', {}],
    ['a failed branch list', 'feat/x', { 'for-each-ref': fail() }],
    ['a dirty tree', 'feat/x', { 'ls-files': ok('new.txt\0') }],
    ['a failed status', 'feat/x', { 'diff HEAD': fail() }],
    [
      'a detached HEAD with lost commits',
      'feat/x',
      { 'for-each-ref': ok('feat/x\0 \0\n'), 'rev-list --count': ok('1\n') },
    ],
  ])('refuses %s without a switch call', async (_, name, over) => {
    const { bad, switched } = clean(over)
    expect((await bad(switchBranch('/r', name)))._tag).toBe('BadRequest')
    expect(switched()).toEqual([])
  })

  it('switches from a detached HEAD whose commits are on a ref', async () => {
    const { go, switched } = clean({ 'for-each-ref': ok('feat/x\0 \0\n'), 'rev-list --count': ok('0\n') })
    await go(switchBranch('/r', 'feat/x'))
    expect(switched()).toHaveLength(1)
  })

  it("git's stderr becomes the message", async () => {
    const { bad } = clean({ switch: fail('error: would overwrite .env') })
    expect((await bad(switchBranch('/r', 'feat/x'))).message).toBe('error: would overwrite .env')
  })
})
