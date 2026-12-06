import { Context, Effect, Layer } from 'effect'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Project, ProjectRepo, Worktree } from '../../shared/types/project'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { Herdr, type HerdrError, type HerdrOffline } from './Herdr'

interface ProjectRow { id: string; name: string; created_at: number; updated_at: number }
interface RepoRow { project_id: string; path: string }

const SAFE_REF = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/
/** Conservative subset of git ref rules; herdr/git still have the last word. */
export const validRef = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 200 && SAFE_REF.test(v) && !v.includes('..') && !v.endsWith('/') && !v.endsWith('.lock')

const validName = (n: unknown): n is string => typeof n === 'string' && n.trim().length > 0 && n.trim().length <= 100

const gitToplevel = (p: string) =>
  new Promise<string>((ok, fail) =>
    execFile('git', ['-C', p, 'rev-parse', '--show-toplevel'], { timeout: 5000 }, (err, out) => (err ? fail(err) : ok(out.trim()))))

/** Absolute, existing, and exactly a git top-level. Returns the canonical path. */
export const validateRepoPath = (p: unknown): Effect.Effect<string, BadRequest> =>
  Effect.gen(function*() {
    if (typeof p !== 'string' || !p.startsWith('/')) return yield* new BadRequest({ message: 'Repo path must be absolute' })
    if (!existsSync(p) || !statSync(p).isDirectory()) return yield* new BadRequest({ message: 'Repo path does not exist' })
    const real = realpathSync(resolve(p))
    const top = yield* Effect.tryPromise({ try: () => gitToplevel(real), catch: () => new BadRequest({ message: 'Not a git repository' }) })
    if (realpathSync(top) !== real) return yield* new BadRequest({ message: 'Path is not the top level of its git repository' })
    return real
  })

export type HerdrState = 'online' | 'offline'

export const makeProjects = (db: Context.Service.Shape<typeof Db>, herdr: Context.Service.Shape<typeof Herdr>) => {
  const rows = (id?: string) =>
    Effect.gen(function*() {
      const ps = yield* (id
        ? db.all<ProjectRow>('SELECT * FROM project WHERE id = ?', id)
        : db.all<ProjectRow>('SELECT * FROM project ORDER BY created_at, id'))
      const repos = yield* (id
        ? db.all<RepoRow>('SELECT project_id, path FROM project_repo WHERE project_id = ? ORDER BY position, path', id)
        : db.all<RepoRow>('SELECT project_id, path FROM project_repo ORDER BY position, path'))
      return { ps, repos }
    })

  const build = (p: ProjectRow, repos: RepoRow[], wts: Map<string, Worktree[]>): Project => ({
    id: p.id,
    name: p.name,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    repos: repos.filter((r) => r.project_id === p.id).map((r): ProjectRepo => ({ path: r.path, name: basename(r.path), worktrees: wts.get(r.path) ?? [] })),
  })

  /** Offline / failing herdr just means no worktrees to show. */
  const worktreesOf = (path: string) => herdr.listWorktrees(path).pipe(Effect.orElseSucceed((): Worktree[] => []))

  const get = (id: string, withWorktrees = true): Effect.Effect<Project, NotFound | DbError> =>
    Effect.gen(function*() {
      const { ps, repos } = yield* rows(id)
      if (!ps[0]) return yield* new NotFound({ message: 'Project not found' })
      const wts = new Map<string, Worktree[]>()
      if (withWorktrees) {
        yield* Effect.forEach(repos, (r) => worktreesOf(r.path).pipe(Effect.tap((w) => Effect.sync(() => wts.set(r.path, w)))), { concurrency: 4 })
      }
      return build(ps[0], repos, wts)
    })

  const touch = (id: string) => db.run('UPDATE project SET updated_at = ? WHERE id = ?', Date.now(), id)

  return {
    /** Project owning `cwd` as one of its repos or herdr worktrees (worktrees need herdr online). */
    byCwd: (cwdIn: string): Effect.Effect<{ project: Project; repo: string; worktree?: Worktree } | undefined, DbError> =>
      Effect.gen(function*() {
        const cwd = resolve(cwdIn)
        const { ps, repos } = yield* rows()
        const projectOf = (r: RepoRow) => build(ps.find((p) => p.id === r.project_id)!, repos, new Map())
        const direct = repos.find((r) => r.path === cwd)
        if (direct) return { project: projectOf(direct), repo: direct.path }
        for (const r of repos) {
          const worktree = (yield* worktreesOf(r.path)).find((w) => resolve(w.path) === cwd)
          if (worktree) return { project: projectOf(r), repo: r.path, worktree }
        }
        return undefined
      }),

    /** No worktrees here (one herdr call per repo is too much for a sidebar list). */
    list: () => rows().pipe(Effect.map(({ ps, repos }) => ps.map((p) => build(p, repos, new Map())))),

    get,

    create: (name: unknown) =>
      Effect.gen(function*() {
        if (!validName(name)) return yield* new BadRequest({ message: 'Project name is required (max 100 characters)' })
        const id = randomUUID(); const now = Date.now()
        yield* db.run('INSERT INTO project (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', id, name.trim(), now, now)
        return yield* get(id, false)
      }),

    rename: (id: string, name: unknown) =>
      Effect.gen(function*() {
        if (!validName(name)) return yield* new BadRequest({ message: 'Project name is required (max 100 characters)' })
        const r = yield* db.run('UPDATE project SET name = ?, updated_at = ? WHERE id = ?', name.trim(), Date.now(), id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        return yield* get(id)
      }),

    /** Piano rows only; never touches herdr. */
    remove: (id: string) =>
      Effect.gen(function*() {
        const r = yield* db.run('DELETE FROM project WHERE id = ?', id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        return { ok: true as const }
      }),

    /** Saves the repo, then mirrors it into herdr when online. Offline still saves. */
    addRepo: (id: string, pathIn: unknown) =>
      Effect.gen(function*() {
        yield* get(id, false)
        const path = yield* validateRepoPath(pathIn)
        const dup = yield* db.get('SELECT 1 AS x FROM project_repo WHERE project_id = ? AND path = ?', id, path)
        if (dup) return yield* new BadRequest({ message: 'Repo is already in this project' })
        const pos = yield* db.get<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM project_repo WHERE project_id = ?', id)
        yield* db.run('INSERT INTO project_repo (project_id, path, position) VALUES (?, ?, ?)', id, path, pos?.n ?? 0)
        yield* touch(id)
        // Any herdr failure (down, error, unparsable) is reported as offline; the repo is saved either way.
        const state: HerdrState = yield* herdr.ensureWorkspace(path, basename(path)).pipe(
          Effect.as('online' as HerdrState),
          Effect.orElseSucceed((): HerdrState => 'offline'),
        )
        return { project: yield* get(id), herdr: state }
      }),

    removeRepo: (id: string, pathIn: unknown) =>
      Effect.gen(function*() {
        if (typeof pathIn !== 'string') return yield* new BadRequest({ message: 'path is required' })
        const r = yield* db.run('DELETE FROM project_repo WHERE project_id = ? AND path = ?', id, pathIn)
        if (r.changes === 0) return yield* new NotFound({ message: 'Repo not found in project' })
        yield* touch(id)
        return yield* get(id)
      }),

    createWorktree: (id: string, repo: unknown, branch: unknown, base: unknown): Effect.Effect<Worktree, BadRequest | NotFound | DbError | HerdrOffline | HerdrError> =>
      Effect.gen(function*() {
        if (typeof repo !== 'string') return yield* new BadRequest({ message: 'repo is required' })
        if (!validRef(branch)) return yield* new BadRequest({ message: 'Invalid branch name' })
        if (!validRef(base)) return yield* new BadRequest({ message: 'Invalid base ref' })
        const hit = yield* db.get('SELECT 1 AS x FROM project_repo WHERE project_id = ? AND path = ?', id, repo)
        if (!hit) return yield* new BadRequest({ message: 'Repo is not part of this project' })
        return yield* herdr.createWorktree(repo, branch, base, branch)
      }),

    /** Git repos one level under ~/code, read-only (herdr has no list method yet). */
    suggest: (root = join(homedir(), 'code')) =>
      Effect.sync(() => {
        try {
          return readdirSync(root, { withFileTypes: true })
            .filter((d) => d.isDirectory() && !d.name.startsWith('.') && existsSync(join(root, d.name, '.git')))
            .map((d) => ({ path: realpathSync(join(root, d.name)), name: d.name }))
            .sort((a, b) => a.name.localeCompare(b.name))
        } catch { return [] }
      }),
  }
}

export class Projects extends Context.Service<Projects, ReturnType<typeof makeProjects>>()('piano/services/Projects') {
  static readonly layer = Layer.effect(
    Projects,
    Effect.gen(function*() {
      return Projects.of(makeProjects(yield* Db, yield* Herdr))
    }),
  )
}
