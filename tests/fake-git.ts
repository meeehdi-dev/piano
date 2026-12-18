import { Effect } from 'effect'
import { mkdirSync } from 'node:fs'
import { DETACHED } from '../shared/types/project'
import type { Exec, ExecResult } from '../server/utils/git'

type Answer = Partial<ExecResult> & { delay?: number }

/** In-memory stand-in for git (and the creds check): records calls, tracks repos/branches/worktrees, never spawns. */
export const fakeGit = () => {
  const calls: { cmd: string; args: string[]; cwd?: string; env?: Record<string, string> }[] = []
  const repos = new Set<string>()
  const branches = new Set<string>()
  const worktrees: { repo: string; path: string; branch: string; prunable?: true }[] = []
  const queued: [string, Answer[]][] = []
  /** Answers calls whose key (cmd, or git args after `-C <dir>`) starts with `key`; in turn, the last one sticks. */
  const on = (key: string, ...answers: Answer[]) => {
    queued.push([key, answers])
  }
  const res = (r: Answer): ExecResult => ({ ok: true, out: '', err: '', ...r })
  const state = (args: string[]): ExecResult => {
    const i = args.indexOf('-C')
    const repo = i >= 0 ? args[i + 1]! : ''
    const a = args.filter((_, j) => j !== i && j !== i + 1 && args[j] !== '--no-optional-locks')
    const k = a.join(' ')
    if (k === 'rev-parse --show-toplevel' && repos.has(repo)) return res({ out: `${repo}\n` })
    if (a[0] === 'check-ref-format') return res({ ok: !/\.\.|^-| |\.lock$/.test(a[2] ?? '-') })
    if (a[0] === 'rev-parse' && a[1] === '--verify') return res({ ok: branches.has(a[3]!.replace('refs/heads/', '')) })
    if (a[0] === 'worktree' && a[1] === 'add') {
      if (branches.has(a[3]!)) return res({ ok: false, err: `fatal: a branch named '${a[3]}' already exists` })
      mkdirSync(a[4]!, { recursive: true })
      branches.add(a[3]!)
      worktrees.push({ repo, path: a[4]!, branch: a[3]! })
      return res()
    }
    // make it fail with on('branch -d', { ok: false, err })
    if (a[0] === 'branch' && (a[1] === '-d' || a[1] === '-D')) {
      branches.delete(a[3]!)
      return res()
    }
    if (a[0] === 'worktree' && a[1] === 'remove') {
      const n = worktrees.findIndex((w) => w.path === a[a.length - 1])
      if (n >= 0) worktrees.splice(n, 1)
      return res()
    }
    if (k === 'worktree list --porcelain') {
      const ent = (p: string, b: string, prunable?: true) =>
        `worktree ${p}\nHEAD abcdef0123\n${b === DETACHED ? 'detached' : `branch refs/heads/${b}`}\n${prunable ? 'prunable gitdir file points to non-existent location\n' : ''}`
      return res({
        out: [
          ent(repo, 'main'),
          ...worktrees.filter((w) => w.repo === repo).map((w) => ent(w.path, w.branch, w.prunable)),
        ].join('\n'),
      })
    }
    return res({ ok: false, err: `fake git: unexpected ${cmdline(args)}` })
  }
  const cmdline = (a: string[]) => a.join(' ')
  const exec: Exec = (cmd, args, o) => {
    calls.push({ cmd, args, cwd: o.cwd, env: o.env })
    const i = args.indexOf('-C')
    const key =
      cmd === 'git' ? args.filter((_, j) => j !== i && j !== i + 1 && args[j] !== '--no-optional-locks').join(' ') : cmd
    const q = queued.findLast(([k]) => key.startsWith(k))
    const a = q && (q[1].length > 1 ? q[1].shift()! : q[1][0]!)
    return Effect.promise(async () => {
      if (a?.delay) await new Promise((r) => setTimeout(r, a.delay))
      return a ? res(a) : state(args)
    })
  }
  /** git args of recorded calls, without `-C <dir>` / `--no-optional-locks`. */
  const keys = () =>
    calls.map((c) =>
      c.cmd === 'git'
        ? c.args.filter((x, j, all) => x !== '-C' && all[j - 1] !== '-C' && x !== '--no-optional-locks').join(' ')
        : c.cmd,
    )
  return { exec, calls, repos, branches, worktrees, on, keys }
}
