import { Effect } from 'effect'
import { execFile } from 'node:child_process'
import { mkdirSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { GitFileStat, GitStat } from '#shared/types/project'
import { BadRequest } from '../services/Errors'

interface GitResult { ok: boolean; out: string; err: string }

/** execFile only (no shell). Never rejects; callers read `ok`. */
const git = (args: string[], cwd?: string, timeout = 15000): Effect.Effect<GitResult> =>
  Effect.promise(() =>
    new Promise<GitResult>((done) =>
      execFile('git', args, { cwd, timeout }, (e, out, err) =>
        done({ ok: !e, out: String(out), err: String(err || e?.message || '').trim() }))))

export const canon = (p: string) => { try { return realpathSync(p) } catch { return resolve(p) } }

/** Parses `git worktree list --porcelain`; skips the main (first) and bare entries. */
export const parseWorktrees = (out: string): { path: string; branch: string }[] =>
  out.split(/\n\s*\n/).filter((b) => b.trim()).slice(1).flatMap((block) => {
    const lines = block.split('\n')
    const path = lines.find((l) => l.startsWith('worktree '))?.slice(9)
    if (!path || lines.includes('bare')) return []
    const ref = lines.find((l) => l.startsWith('branch '))?.slice(7)
    return [{ path: canon(path), branch: ref?.startsWith('refs/heads/') ? ref.slice(11) : 'detached' }]
  })

export const listWorktrees = (repo: string): Effect.Effect<{ path: string; branch: string }[], BadRequest> =>
  Effect.gen(function*() {
    const r = yield* git(['-C', repo, 'worktree', 'list', '--porcelain'])
    if (!r.ok) return yield* new BadRequest({ message: r.err || 'git worktree list failed' })
    return parseWorktrees(r.out)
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

/** For idempotent retries: is `path` already a worktree of `repo` on branch `b`? */
export const isWorktreeOf = (repo: string, path: string, b: string): Effect.Effect<boolean> =>
  listWorktrees(repo).pipe(
    Effect.map((l) => l.some((w) => w.path === canon(path) && w.branch === b)),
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

/** Tracked numstat vs HEAD + untracked paths; any git failure => undefined. */
const diffRaw = (cwd: string): Effect.Effect<{ tracked: GitFileStat[]; untracked: string[] } | undefined> =>
  Effect.gen(function*() {
    const [d, u] = yield* Effect.all([
      git(['--no-optional-locks', '-C', cwd, 'diff', 'HEAD', '--numstat', '-z', '--no-renames'], undefined, 5000),
      git(['--no-optional-locks', '-C', cwd, 'ls-files', '--others', '--exclude-standard', '-z'], undefined, 5000),
    ], { concurrency: 2 })
    if (!d.ok || !u.ok) return undefined
    return { tracked: numstatFiles(d.out), untracked: u.out.split('\0').filter(Boolean) }
  })

/** Uncommitted change counts vs HEAD; untracked files count as files, not lines. Any git failure => undefined. */
export const diffStat = (cwd: string): Effect.Effect<GitStat | undefined> =>
  diffRaw(cwd).pipe(Effect.map((r) => r && {
    files: r.tracked.length + r.untracked.length,
    added: r.tracked.reduce((n, x) => n + x.added, 0),
    removed: r.tracked.reduce((n, x) => n + x.removed, 0),
    untracked: r.untracked.length,
  }))

/** Per-file changes vs HEAD (untracked appended with 0 lines), sorted by path. Any git failure => undefined. */
export const diffFiles = (cwd: string): Effect.Effect<GitFileStat[] | undefined> =>
  diffRaw(cwd).pipe(Effect.map((r) => r && [
    ...r.tracked,
    ...r.untracked.map((path) => ({ path, added: 0, removed: 0, untracked: true })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))))
