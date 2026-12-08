import { Context, Effect } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { GitFileStat, GitStat } from '#shared/types/project'
import { BadRequest, Conflict } from '../services/Errors'

export interface ExecResult { ok: boolean; out: string; err: string; killed?: boolean }
export type Exec = (cmd: string, args: string[], o: { cwd?: string; timeout: number; env?: Record<string, string> }) => Effect.Effect<ExecResult>

/** execFile only (no shell). Never rejects; callers read `ok`. `env` is merged over process.env. */
export const execFileRunner: Exec = (cmd, args, { cwd, timeout, env }) =>
  Effect.promise(() =>
    new Promise<ExecResult>((done) =>
      execFile(cmd, args, { cwd, timeout, env: env && { ...process.env, ...env } }, (e, out, err) =>
        done({ ok: !e, out: String(out), err: String(err || e?.message || '').trim(), killed: e?.killed }))))

/** The one place git (and the creds check) is started; tests provide a fake. */
export const GitExec = Context.Reference<Exec>('piano/utils/GitExec', { defaultValue: () => execFileRunner })

const git = (args: string[], cwd?: string, timeout = 15000, env?: Record<string, string>): Effect.Effect<ExecResult> =>
  Effect.gen(function*() { return yield* (yield* GitExec)('git', args, { cwd, timeout, env }) })

/** `git rev-parse --show-toplevel` of `p`; undefined when it is not in a repo. */
export const toplevel = (p: string): Effect.Effect<string | undefined> =>
  git(['-C', p, 'rev-parse', '--show-toplevel'], undefined, 5000).pipe(Effect.map((r) => (r.ok ? r.out.trim() : undefined)))

/** Never prompt: network ops must fail fast instead of hanging on a TTY/GUI prompt. */
const NET_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', GCM_INTERACTIVE: 'never' }

export const canon = (p: string) => { try { return realpathSync(p) } catch { return resolve(p) } }

const blocks = (out: string) => out.split(/\n\s*\n/).filter((b) => b.trim())
const branchOf = (lines: string[]) => {
  const ref = lines.find((l) => l.startsWith('branch '))?.slice(7)
  return ref?.startsWith('refs/heads/') ? ref.slice(11) : 'detached'
}

/** Parses `git worktree list --porcelain`; skips the main (first) and bare entries. */
export const parseWorktrees = (out: string): { path: string; branch: string }[] =>
  blocks(out).slice(1).flatMap((block) => {
    const lines = block.split('\n')
    const path = lines.find((l) => l.startsWith('worktree '))?.slice(9)
    if (!path || lines.includes('bare')) return []
    return [{ path: canon(path), branch: branchOf(lines) }]
  })

/** Branch of the main (first) checkout, or `detached`; undefined when empty or bare. */
export const mainBranch = (out: string): string | undefined => {
  const lines = blocks(out)[0]?.split('\n')
  return lines && !lines.includes('bare') ? branchOf(lines) : undefined
}

export const listWorktrees = (repo: string): Effect.Effect<{ main?: string; list: { path: string; branch: string }[] }, BadRequest> =>
  Effect.gen(function*() {
    const r = yield* git(['-C', repo, 'worktree', 'list', '--porcelain'])
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree list failed' })
    return { main: mainBranch(r.out), list: parseWorktrees(r.out) }
  })

export const checkBranch = (repo: string, b: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function*() {
    if (typeof b !== 'string' || !b.trim() || b.startsWith('-')) return yield* new BadRequest({ message: 'Invalid branch name' })
    if (!(yield* git(['-C', repo, 'check-ref-format', '--branch', b])).ok) return yield* new BadRequest({ message: 'Invalid branch name' })
    if ((yield* git(['-C', repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`])).ok)
      return yield* new BadRequest({ message: `Branch ${b} already exists` })
  })

/** `git worktree add -b <b> <path> HEAD`; git's stderr becomes the error message. */
export const addWorktree = (repo: string, path: string, b: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function*() {
    yield* Effect.try({ try: () => mkdirSync(dirname(path), { recursive: true }), catch: (e) => new BadRequest({ message: String(e) }) })
    const r = yield* git(['-C', repo, 'worktree', 'add', '-b', b, path, 'HEAD'])
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree add failed' })
  })

/** `git worktree remove <path>` (never --force: dirty/locked worktrees fail); git's stderr becomes the error message. */
export const removeWorktree = (repo: string, path: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function*() {
    const r = yield* git(['-C', repo, 'worktree', 'remove', path], undefined, 300_000)
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree remove failed' })
  })

/** `git branch -d` (never -D: git refuses unmerged branches). Returns the result; callers decide. */
export const deleteBranch = (repo: string, b: string): Effect.Effect<ExecResult> =>
  git(['-C', repo, 'branch', '-d', '--', b])

/** For idempotent retries: is `path` already a worktree of `repo` on branch `b`? */
export const isWorktreeOf = (repo: string, path: string, b: string): Effect.Effect<boolean> =>
  listWorktrees(repo).pipe(
    Effect.map(({ list }) => list.some((w) => w.path === canon(path) && w.branch === b)),
    Effect.orElseSucceed(() => false))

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
  git(['--no-optional-locks', '-C', cwd, 'rev-list', '--left-right', '--count', '@{upstream}...HEAD'], undefined, 5000).pipe(
    Effect.map((r) => {
      const [behind = NaN, ahead = NaN] = r.out.trim().split(/\s+/).map(Number)
      return r.ok && Number.isInteger(behind) && Number.isInteger(ahead) ? { ahead, behind } : undefined
    }))

/** Tracked numstat vs HEAD + untracked paths (+ ahead/behind when upstream); any git failure in the first two => undefined. */
const diffRaw = (cwd: string): Effect.Effect<{ tracked: GitFileStat[]; untracked: string[]; ahead?: number; behind?: number } | undefined> =>
  Effect.gen(function*() {
    const [d, u, ab] = yield* Effect.all([
      git(['--no-optional-locks', '-C', cwd, 'diff', 'HEAD', '--numstat', '-z', '--no-renames'], undefined, 5000),
      git(['--no-optional-locks', '-C', cwd, 'ls-files', '--others', '--exclude-standard', '-z'], undefined, 5000),
      aheadBehind(cwd),
    ], { concurrency: 3 })
    if (!d.ok || !u.ok) return undefined
    return { tracked: numstatFiles(d.out), untracked: u.out.split('\0').filter(Boolean), ...ab }
  })

/** Uncommitted change counts vs HEAD; untracked files count as files, not lines. Any git failure => undefined. */
export const diffStat = (cwd: string): Effect.Effect<GitStat | undefined> =>
  diffRaw(cwd).pipe(Effect.map((r) => r && {
    files: r.tracked.length + r.untracked.length,
    added: r.tracked.reduce((n, x) => n + x.added, 0),
    removed: r.tracked.reduce((n, x) => n + x.removed, 0),
    untracked: r.untracked.length,
    ...(r.ahead !== undefined && { ahead: r.ahead, behind: r.behind }),
  }))

/** Per-file changes vs HEAD (untracked appended with 0 lines), sorted by path. Any git failure => undefined. */
export const diffFiles = (cwd: string): Effect.Effect<GitFileStat[] | undefined> =>
  diffRaw(cwd).pipe(Effect.map((r) => r && [
    ...r.tracked,
    ...r.untracked.map((path) => ({ path, added: 0, removed: 0, untracked: true })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))))

/** Display only: `branch` has commits since creation (reflog > 1) and they're all in `base`. Squash merges aren't detected. */
export const isMerged = (cwd: string, branch: string, base: string | undefined): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    if (!base || base === 'detached' || branch === 'detached' || base === branch) return false
    const a = yield* git(['--no-optional-locks', '-C', cwd, 'merge-base', '--is-ancestor', 'HEAD', `refs/heads/${base}`], undefined, 5000)
    if (!a.ok) return false
    const r = yield* git(['--no-optional-locks', '-C', cwd, 'reflog', 'show', '--format=%H', `refs/heads/${branch}`], undefined, 5000)
    return r.ok && r.out.split('\n').filter(Boolean).length > 1
  })

/** `git fetch --quiet` per cwd (non-interactive, 30 s, concurrency 4); failures are ignored. */
export const fetchAll = (cwds: string[]): Effect.Effect<void> =>
  Effect.forEach(cwds, (c) => git(['-C', c, 'fetch', '--quiet'], undefined, 30000, NET_ENV), { concurrency: 4, discard: true })

const redact = (m: string) => m.replace(/:\/\/[^/\s@]+@/g, '://***@')

/** `git-creds-check` from PATH, else ~/.local/bin; undefined when not installed (check skipped). */
export const findCredsCheck = (): string | undefined =>
  [...(process.env.PATH ?? '').split(':').filter(Boolean).map((d) => join(d, 'git-creds-check')), join(homedir(), '.local/bin/git-creds-check')]
    .find((p) => existsSync(p))

const runCreds = (cmd: string): Effect.Effect<void, BadRequest> =>
  Effect.gen(function*() { return yield* (yield* GitExec)(cmd, [], { timeout: 15000 }) }).pipe(
    Effect.flatMap((r) => (r.ok ? Effect.void : Effect.fail(new BadRequest({ message: `${redact(`${r.out}${r.err}`.trim() || r.err)} Unlock your credentials, then retry.` })))))

const syncing = new Set<string>()

/**
 * Deliberate write+network exception: creds check, fetch, `pull --rebase` when behind, `push` when ahead. Never forces;
 * aborts a conflicted rebase. `creds` = creds-check executable (undefined skips).
 */
export const syncRepo = (cwd: string, creds: string | undefined): Effect.Effect<{ pulled: number; pushed: number }, BadRequest | Conflict> =>
  Effect.gen(function*() {
    if (syncing.has(cwd)) return yield* new Conflict({ message: 'Sync already running' })
    syncing.add(cwd)
    return yield* Effect.gen(function*() {
      const step = (name: string, args: string[], timeout: number) =>
        Effect.gen(function*() {
          const r = yield* git(['-C', cwd, ...args], undefined, timeout, NET_ENV)
          if (r.killed) return yield* new BadRequest({ message: `git ${name} timed out` })
          if (!r.ok) return yield* new BadRequest({ message: redact(r.err) || `git ${name} failed` })
          return r
        })
      if (creds) yield* runCreds(creds)
      if (!(yield* git(['-C', cwd, 'symbolic-ref', '-q', 'HEAD'])).ok) return yield* new BadRequest({ message: 'Detached HEAD' })
      if (!(yield* git(['-C', cwd, 'rev-parse', '--abbrev-ref', '@{u}'])).ok) return yield* new BadRequest({ message: 'No upstream branch' })
      yield* step('fetch', ['fetch'], 30000)
      const count = Effect.flatMap(aheadBehind(cwd), (c) => (c ? Effect.succeed(c) : Effect.fail(new BadRequest({ message: 'No upstream branch' }))))
      const { behind } = yield* count
      if (behind > 0) {
        const r = yield* git(['-C', cwd, 'pull', '--rebase'], undefined, 60000, NET_ENV)
        if (!r.ok) {
          for (const d of ['rebase-merge', 'rebase-apply']) {
            const p = yield* git(['-C', cwd, 'rev-parse', '--git-path', d])
            if (p.ok && existsSync(resolve(cwd, p.out.trim()))) { yield* git(['-C', cwd, 'rebase', '--abort']); break }
          }
          return yield* new BadRequest({ message: r.killed ? 'git pull timed out' : redact(r.err) || 'git pull failed' })
        }
      }
      const { ahead } = yield* count
      if (ahead > 0) yield* step('push', ['push'], 60000)
      return { pulled: behind, pushed: ahead }
    }).pipe(Effect.ensuring(Effect.sync(() => { syncing.delete(cwd) })))
  })
