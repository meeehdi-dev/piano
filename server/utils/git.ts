import { Context, Effect } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DETACHED, type GitBranch, type GitCommit, type GitFileStat, type GitStat } from '../../shared/types/project'
import { BadRequest } from '../services/Errors'

export interface ExecResult {
  ok: boolean
  out: string
  err: string
  killed?: boolean
}
export type Exec = (
  cmd: string,
  args: string[],
  o: { cwd?: string; timeout: number; env?: Record<string, string> },
) => Effect.Effect<ExecResult>

/** execFile only (no shell); also starts `open` (Ghostty). Never rejects; callers read `ok`. `env` is merged over process.env. */
const execFileRunner: Exec = (cmd, args, { cwd, timeout, env }) =>
  Effect.promise(
    () =>
      new Promise<ExecResult>((done) =>
        execFile(cmd, args, { cwd, timeout, env: env && { ...process.env, ...env } }, (e, out, err) =>
          done({ ok: !e, out: String(out), err: String(err || e?.message || '').trim(), killed: e?.killed }),
        ),
      ),
  )

/** The one place git (and the creds check) is started; tests provide a fake. */
export const GitExec = Context.Reference<Exec>('piano/utils/GitExec', { defaultValue: () => execFileRunner })

const git = (args: string[], cwd?: string, timeout = 15000, env?: Record<string, string>): Effect.Effect<ExecResult> =>
  Effect.gen(function* () {
    return yield* (yield* GitExec)('git', args, { cwd, timeout, env })
  })

/** `git rev-parse --show-toplevel` of `p`; undefined when it is not in a repo. */
export const toplevel = (p: string): Effect.Effect<string | undefined> =>
  git(['-C', p, 'rev-parse', '--show-toplevel'], undefined, 5000).pipe(
    Effect.map((r) => (r.ok ? r.out.trim() : undefined)),
  )

/** Never prompt: network ops must fail fast instead of hanging on a TTY/GUI prompt. */
const NET_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', GCM_INTERACTIVE: 'never' }

export const canon = (p: string) => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

const blocks = (out: string) => out.split(/\n\s*\n/).filter((b) => b.trim())
const branchOf = (lines: string[]) => {
  const ref = lines.find((l) => l.startsWith('branch '))?.slice(7)
  return ref?.startsWith('refs/heads/') ? ref.slice(11) : DETACHED
}
const shaOf = (lines: string[]) => lines.find((l) => l.startsWith('HEAD '))?.slice(5, 12)

/** Parses `git worktree list --porcelain`; skips the main (first) and bare entries. */
export const parseWorktrees = (out: string): { path: string; branch: string; sha?: string; prunable?: true }[] =>
  blocks(out)
    .slice(1)
    .flatMap((block) => {
      const lines = block.split('\n')
      const path = lines.find((l) => l.startsWith('worktree '))?.slice(9)
      if (!path || lines.includes('bare')) return []
      const branch = branchOf(lines)
      const sha = branch === DETACHED ? shaOf(lines) : undefined
      const prunable = lines.some((l) => l === 'prunable' || l.startsWith('prunable '))
      return [{ path: canon(path), branch, ...(sha && { sha }), ...(prunable && { prunable: true as const }) }]
    })

/** Branch of the main (first) checkout, or `DETACHED` (then with `sha`); undefined when empty or bare. */
export const mainBranch = (out: string): { branch: string; sha?: string } | undefined => {
  const lines = blocks(out)[0]?.split('\n')
  if (!lines || lines.includes('bare')) return undefined
  const branch = branchOf(lines)
  const sha = branch === DETACHED ? shaOf(lines) : undefined
  return { branch, ...(sha && { sha }) }
}

export type WorktreeEntry = ReturnType<typeof parseWorktrees>[number]

export const listWorktrees = (
  repo: string,
): Effect.Effect<{ main?: string; mainSha?: string; list: WorktreeEntry[] }, BadRequest> =>
  Effect.gen(function* () {
    const r = yield* git(['-C', repo, 'worktree', 'list', '--porcelain'])
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree list failed' })
    const m = mainBranch(r.out)
    return { main: m?.branch, ...(m?.sha && { mainSha: m.sha }), list: parseWorktrees(r.out) }
  })

export const checkBranch = (repo: string, b: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function* () {
    if (typeof b !== 'string' || !b.trim() || b.startsWith('-'))
      return yield* new BadRequest({ message: 'Invalid branch name' })
    if (!(yield* git(['-C', repo, 'check-ref-format', '--branch', b])).ok)
      return yield* new BadRequest({ message: 'Invalid branch name' })
    if ((yield* git(['-C', repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`])).ok)
      return yield* new BadRequest({ message: `Branch ${b} already exists` })
  })

/** `git worktree add -b <b> <path> HEAD`; git's stderr becomes the error message. */
export const addWorktree = (repo: string, path: string, b: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function* () {
    yield* Effect.try({
      try: () => mkdirSync(dirname(path), { recursive: true }),
      catch: (e) => new BadRequest({ message: String(e) }),
    })
    const r = yield* git(['-C', repo, 'worktree', 'add', '-b', b, path, 'HEAD'])
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree add failed' })
  })

/** `git worktree remove <path>` (`--force` only when `force`: dirty worktrees go; a locked one still fails); git's stderr becomes the error message. */
export const removeWorktree = (repo: string, path: string, force = false): Effect.Effect<void, BadRequest> =>
  Effect.gen(function* () {
    const r = yield* git(['-C', repo, 'worktree', 'remove', ...(force ? ['--force'] : []), path], undefined, 300_000)
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree remove failed' })
  })

/** `git branch -d` (`-D` only when `force`: git refuses unmerged branches with -d). Returns the result; callers decide. */
export const deleteBranch = (repo: string, b: string, force = false): Effect.Effect<ExecResult> =>
  git(['-C', repo, 'branch', force ? '-D' : '-d', '--', b])

/** For idempotent retries: is `path` already a worktree of `repo` on branch `b`? */
export const isWorktreeOf = (repo: string, path: string, b: string): Effect.Effect<boolean> =>
  listWorktrees(repo).pipe(
    Effect.map(({ list }) => list.some((w) => w.path === canon(path) && w.branch === b)),
    Effect.orElseSucceed(() => false),
  )

/** Parses `git diff --numstat -z --no-renames` per file; binary (`-\t-`) has 0 lines. */
export const numstatFiles = (out: string): GitFileStat[] =>
  out.split('\0').flatMap((rec) => {
    const [a, r, ...p] = rec.split('\t')
    if (!rec || r === undefined) return []
    const binary = a === '-' && r === '-'
    return [{ path: p.join('\t'), added: Number(a) || 0, removed: Number(r) || 0, ...(binary && { binary }) }]
  })

/** Counts of `numstatFiles`; binary counts as a file with 0 lines. */
export const parseNumstat = (out: string): { files: number; added: number; removed: number } => {
  const f = numstatFiles(out)
  return { files: f.length, added: f.reduce((n, x) => n + x.added, 0), removed: f.reduce((n, x) => n + x.removed, 0) }
}

/** Commits behind/ahead of the local upstream ref; undefined without upstream (or detached). */
const aheadBehind = (cwd: string): Effect.Effect<{ ahead: number; behind: number } | undefined> =>
  git(
    ['--no-optional-locks', '-C', cwd, 'rev-list', '--left-right', '--count', '@{upstream}...HEAD'],
    undefined,
    5000,
  ).pipe(
    Effect.map((r) => {
      const [behind = NaN, ahead = NaN] = r.out.trim().split(/\s+/).map(Number)
      return r.ok && Number.isInteger(behind) && Number.isInteger(ahead) ? { ahead, behind } : undefined
    }),
  )

const RANGES = { ahead: '@{upstream}..HEAD', worktree: 'main-worktree/HEAD..HEAD', behind: 'HEAD..@{upstream}' }

/** Up to 10 commits in a range: ahead (unpushed), worktree (ahead of the main checkout's HEAD) or behind (upstream-only); any git failure => undefined. */
export const recentCommits = (cwd: string, range: keyof typeof RANGES): Effect.Effect<GitCommit[] | undefined> =>
  git(
    [
      '--no-optional-locks',
      '-C',
      cwd,
      'log',
      '-n',
      '10',
      '--no-color',
      '--no-show-signature',
      '--format=%h%x1f%ct%x1f%an%x1f%s',
      RANGES[range],
      '--',
    ],
    undefined,
    5000,
  ).pipe(
    Effect.map((r) =>
      r.ok
        ? r.out
            .split('\n')
            .filter(Boolean)
            .map((l) => {
              const [sha = '', ct = '', author = '', ...subject] = l.split('\x1f')
              return { sha, subject: subject.join('\x1f'), author, at: Number(ct) * 1000 }
            })
        : undefined,
    ),
  )

/** Tracked numstat vs HEAD + untracked paths (+ ahead/behind when upstream); any git failure in the first two => undefined. */
const diffRaw = (
  cwd: string,
): Effect.Effect<{ tracked: GitFileStat[]; untracked: string[]; ahead?: number; behind?: number } | undefined> =>
  Effect.gen(function* () {
    const [d, u, ab] = yield* Effect.all(
      [
        git(['--no-optional-locks', '-C', cwd, 'diff', 'HEAD', '--numstat', '-z', '--no-renames'], undefined, 5000),
        git(['--no-optional-locks', '-C', cwd, 'ls-files', '--others', '--exclude-standard', '-z'], undefined, 5000),
        aheadBehind(cwd),
      ],
      { concurrency: 3 },
    )
    if (!d.ok || !u.ok) return undefined
    return { tracked: numstatFiles(d.out), untracked: u.out.split('\0').filter(Boolean), ...ab }
  })

/** Uncommitted change counts vs HEAD; untracked files count as files, not lines. Any git failure => undefined. */
export const diffStat = (cwd: string): Effect.Effect<GitStat | undefined> =>
  diffRaw(cwd).pipe(
    Effect.map(
      (r) =>
        r && {
          files: r.tracked.length + r.untracked.length,
          added: r.tracked.reduce((n, x) => n + x.added, 0),
          removed: r.tracked.reduce((n, x) => n + x.removed, 0),
          untracked: r.untracked.length,
          ...(r.ahead !== undefined && { ahead: r.ahead, behind: r.behind }),
        },
    ),
  )

const byPath = (a: GitFileStat, b: GitFileStat) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

/** Per-file changes vs HEAD (untracked appended with 0 lines), sorted by path. Any git failure => undefined. */
export const diffFiles = (cwd: string): Effect.Effect<GitFileStat[] | undefined> =>
  diffRaw(cwd).pipe(
    Effect.map(
      (r) =>
        r &&
        [...r.tracked, ...r.untracked.map((path) => ({ path, added: 0, removed: 0, untracked: true }))].sort(byPath),
    ),
  )

/** A hex commit id (7-40 chars); anything else (`--output=x`, `HEAD`) never reaches git. */
export const isSha = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{7,40}$/.test(s)

/** Per-file changes of one commit (`git show --numstat`; merges: git's default combined diff), sorted by path. Invalid sha or git failure => undefined. */
export const commitFiles = (cwd: string, sha: string): Effect.Effect<GitFileStat[] | undefined> =>
  !isSha(sha)
    ? Effect.succeed(undefined)
    : git(
        ['--no-optional-locks', '-C', cwd, 'show', '--format=', '--numstat', '-z', '--no-renames', sha, '--'],
        undefined,
        5000,
      ).pipe(Effect.map((r) => (r.ok ? numstatFiles(r.out).sort(byPath) : undefined)))

/** `branch` has commits since creation (reflog > 1) and they're all in `base`; a detached HEAD is merged only when no commit is unreachable from any branch, tag or remote. Squash merges aren't detected. */
export const isMerged = (cwd: string, branch: string, base: string | undefined): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (branch === DETACHED) {
      const c = yield* git(
        ['--no-optional-locks', '-C', cwd, 'rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes'],
        undefined,
        5000,
      )
      return c.ok && c.out.trim() === '0'
    }
    if (!base || base === DETACHED || base === branch) return false
    const a = yield* git(
      ['--no-optional-locks', '-C', cwd, 'merge-base', '--is-ancestor', 'HEAD', `refs/heads/${base}`],
      undefined,
      5000,
    )
    if (!a.ok) return false
    const r = yield* git(
      ['--no-optional-locks', '-C', cwd, 'reflog', 'show', '--format=%H', `refs/heads/${branch}`],
      undefined,
      5000,
    )
    return r.ok && r.out.split('\n').filter(Boolean).length > 1
  })

/** `git fetch --quiet` per cwd (non-interactive, 30 s, concurrency 4); failures are ignored. */
export const fetchAll = (cwds: string[]): Effect.Effect<void> =>
  Effect.forEach(cwds, (c) => git(['-C', c, 'fetch', '--quiet'], undefined, 30000, NET_ENV), {
    concurrency: 4,
    discard: true,
  })

/** The merge or rebase in progress in `cwd`, if any (ref files, or rebase-merge / rebase-apply dirs). */
const inProgress = (cwd: string): Effect.Effect<'merge' | 'rebase' | undefined> =>
  Effect.gen(function* () {
    const has = (ref: string) => git(['-C', cwd, 'rev-parse', '--verify', '--quiet', ref], undefined, 5000)
    if ((yield* has('REBASE_HEAD')).ok) return 'rebase'
    for (const d of ['rebase-merge', 'rebase-apply']) {
      const r = yield* git(['-C', cwd, 'rev-parse', '--git-path', d], undefined, 5000)
      if (r.ok && existsSync(resolve(cwd, r.out.trim()))) return 'rebase'
    }
    if ((yield* has('MERGE_HEAD')).ok) return 'merge'
  })

/** `git push` / `git pull --no-edit` (non-interactive, 120 s); git's stderr becomes the error message. A pull is refused while a merge or rebase is in progress; a failed pull aborts the merge or rebase it started. */
export const syncBranch = (cwd: string, op: 'push' | 'pull'): Effect.Effect<void, BadRequest> =>
  Effect.gen(function* () {
    if (op === 'pull' && (yield* inProgress(cwd)))
      return yield* new BadRequest({ message: 'A merge or rebase is in progress.' })
    const r = yield* git(['-C', cwd, ...(op === 'push' ? ['push'] : ['pull', '--no-edit'])], undefined, 120_000, {
      ...NET_ENV,
      GIT_EDITOR: 'true',
    })
    if (r.ok) return
    if (op === 'pull') {
      const p = yield* inProgress(cwd)
      if (p) yield* git(['-C', cwd, p, '--abort'], undefined, 30000)
    }
    return yield* new BadRequest({ message: r.err || `git ${op} failed` })
  })

/** Local branches, newest commit first. Any git failure => undefined. */
export const listBranches = (cwd: string): Effect.Effect<GitBranch[] | undefined> =>
  git(
    [
      '--no-optional-locks',
      '-C',
      cwd,
      'for-each-ref',
      '--sort=-committerdate',
      // not `refname:short`: it changes the name when a tag has the same one
      '--format=%(refname:lstrip=2)%00%(HEAD)%00%(worktreepath)',
      'refs/heads',
    ],
    undefined,
    5000,
  ).pipe(
    Effect.map((r) =>
      r.ok
        ? r.out
            .split('\n')
            .filter(Boolean)
            .map((l): GitBranch => {
              const [name = '', head, path] = l.split('\0')
              return { name, ...(head === '*' ? { current: true } : path ? { worktree: true } : {}) }
            })
        : undefined,
    ),
  )

/** `git switch` to an existing local branch of a clean checkout that loses no commits; git's stderr becomes the error message. */
export const switchBranch = (cwd: string, branch: unknown): Effect.Effect<void, BadRequest> =>
  Effect.gen(function* () {
    const no = (message: string) => new BadRequest({ message })
    if (typeof branch !== 'string' || branch.startsWith('-')) return yield* no('Invalid branch name')
    const all = yield* listBranches(cwd)
    if (!all) return yield* no('git for-each-ref failed')
    const b = all.find((x) => x.name === branch)
    if (!b) return yield* no('Unknown branch')
    if (b.current) return yield* no(`Already on ${branch}`)
    if (b.worktree) return yield* no(`Branch ${branch} is open in another worktree`)
    const stat = yield* diffStat(cwd)
    if (!stat) return yield* no('git status failed')
    if (stat.files) return yield* no('There are changed files')
    if (!all.some((x) => x.current) && !(yield* isMerged(cwd, DETACHED, undefined)))
      return yield* no('The detached HEAD has commits that no branch, tag or remote contains')
    const r = yield* git(
      ['-C', cwd, 'switch', '--no-guess', '--no-overwrite-ignore', branch],
      undefined,
      120_000,
      NET_ENV,
    )
    if (!r.ok) return yield* no(r.err || 'git switch failed')
  })

/** Unified diff of one changed file vs HEAD (untracked: vs /dev/null), or of commit `sha` (`git show`); `path` must come from `diffFiles(cwd)` / `commitFiles(cwd, sha)`. Undefined on git failure. */
export const fileDiff = (cwd: string, f: GitFileStat, sha?: string): Effect.Effect<string | undefined> =>
  git(
    [
      '--no-optional-locks',
      '-C',
      cwd,
      ...(sha
        ? ['show', '--format=', '--no-color', '--no-ext-diff', '--no-renames', sha, '--', f.path]
        : [
            'diff',
            '--no-color',
            '--no-ext-diff',
            ...(f.untracked ? ['--no-index', '--', '/dev/null', f.path] : ['HEAD', '--', f.path]),
          ]),
    ],
    undefined,
    5000,
  )
    // --no-index exits 1 when files differ
    .pipe(Effect.map((r) => (r.ok || (f.untracked && r.out) ? r.out : undefined)))
