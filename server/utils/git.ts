import { Effect } from 'effect'
import { execFile } from 'node:child_process'
import { mkdirSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { BadRequest } from '../services/Errors'

interface GitResult { ok: boolean; out: string; err: string }

/** execFile only (no shell). Never rejects; callers read `ok`. */
const git = (args: string[], cwd?: string): Effect.Effect<GitResult> =>
  Effect.promise(() =>
    new Promise<GitResult>((done) =>
      execFile('git', args, { cwd, timeout: 15000 }, (e, out, err) =>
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
