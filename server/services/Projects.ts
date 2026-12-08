import { Context, Effect, Layer } from 'effect'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { Project, ProjectRepo } from '../../shared/types/project'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { isLucide } from '../utils/icons'
import { canon, listWorktrees } from '../utils/git'
import { AppConfig, expandPath } from './Config'

interface ProjectRow { id: string; name: string; created_at: number; updated_at: number; icon?: string | null }
interface RepoRow { project_id: string; path: string }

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

export const makeProjects = (db: Context.Service.Shape<typeof Db>, dataDir = expandPath('~/.piano')) => {
  /** The project's own folder; project-level chats run here. */
  const folderOf = (id: string) => join(canon(dataDir), 'projects', id)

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

  const build = (p: ProjectRow, repos: RepoRow[]): Project => ({
    id: p.id,
    name: p.name,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    icon: p.icon ?? null,
    cwd: folderOf(p.id),
    repos: repos.filter((r) => r.project_id === p.id).map((r): ProjectRepo => ({ path: r.path, name: basename(r.path) })),
  })

  const get = (id: string): Effect.Effect<Project, NotFound | DbError> =>
    Effect.gen(function*() {
      const { ps, repos } = yield* rows(id)
      if (!ps[0]) return yield* new NotFound({ message: 'Project not found' })
      return build(ps[0], repos)
    })

  const touch = (id: string) => db.run('UPDATE project SET updated_at = ? WHERE id = ?', Date.now(), id)

  const rememberWorktree = (repo: string, path: string, branch: string) =>
    db.run('INSERT OR IGNORE INTO repo_worktree (repo, path, branch) VALUES (?, ?, ?)', repo, path, branch)

  // shortcut: 10 s cache, drop if lists feel stale
  const wtCache = new Map<string, { at: number; list: { path: string; branch: string }[] }>()
  const worktreesOf = (repo: string) =>
    Effect.gen(function*() {
      const hit = wtCache.get(repo)
      let live = hit && Date.now() - hit.at < 10_000 ? hit.list : undefined
      if (!live) {
        // failures are cached too (empty list) so a broken repo isn't re-spawned on every poll
        live = yield* listWorktrees(repo).pipe(Effect.orElseSucceed(() => []))
        wtCache.set(repo, { at: Date.now(), list: live })
        for (const w of live) yield* rememberWorktree(repo, w.path, w.branch)
      }
      const saved = yield* db.all<{ path: string; branch: string }>('SELECT path, branch FROM repo_worktree WHERE repo = ? ORDER BY rowid', repo)
      const seen = new Set<string>()
      return [...(live ?? []), ...saved].filter((w) => !seen.has(w.path) && !!seen.add(w.path))
    })

  type Cwd = { cwd: string; repo?: string; branch?: string; missing?: true; projectId: string }
  /** Every project folder, repo and worktree (`repo` absent for the project's own folder). */
  const cwds = (): Effect.Effect<Cwd[], DbError> =>
    Effect.gen(function*() {
      const { ps, repos } = yield* rows()
      const per = yield* Effect.forEach(repos, (r) =>
        worktreesOf(r.path).pipe(Effect.map((ws): Cwd[] => [
          { cwd: r.path, repo: r.path, projectId: r.project_id },
          ...ws.map((w) => ({ cwd: w.path, repo: r.path, branch: w.branch, ...(existsSync(w.path) ? {} : { missing: true as const }), projectId: r.project_id })),
        ])), { concurrency: 4 })
      return [...ps.map((p): Cwd => ({ cwd: folderOf(p.id), projectId: p.id })), ...per.flat()]
    })

  return {
    rememberWorktree,
    cwds,

    /** Project owning `cwd` as its folder (no `repo`), a repo or one of its worktrees (`branch` set). */
    byCwd: (cwdIn: string): Effect.Effect<{ project: Project; repo?: string; branch?: string } | undefined, DbError> =>
      Effect.gen(function*() {
        const cwd = resolve(cwdIn)
        const { ps, repos } = yield* rows()
        const own = ps.find((p) => folderOf(p.id) === cwd)
        if (own) return { project: build(own, repos) }
        const direct = repos.find((r) => r.path === cwd)
        if (direct) return { project: build(ps.find((p) => p.id === direct.project_id)!, repos), repo: direct.path }
        const wt = (yield* cwds()).find((c) => c.cwd === cwd && c.branch)
        return wt ? { project: build(ps.find((p) => p.id === wt.projectId)!, repos), repo: wt.repo, branch: wt.branch } : undefined
      }),

    list: () => rows().pipe(Effect.map(({ ps, repos }) => ps.map((p) => build(p, repos)))),

    get,

    create: (name: unknown, icon?: unknown) =>
      Effect.gen(function*() {
        if (!validName(name)) return yield* new BadRequest({ message: 'Project name is required (max 100 characters)' })
        if (icon != null && !isLucide(icon)) return yield* new BadRequest({ message: 'Unknown icon' })
        const id = randomUUID(); const now = Date.now()
        yield* db.run('INSERT INTO project (id, name, created_at, updated_at, icon) VALUES (?, ?, ?, ?, ?)', id, name.trim(), now, now, icon ?? null)
        return yield* get(id)
      }),

    /** Patch name and/or icon; only provided fields are validated; icon null resets. */
    update: (id: string, patch: { name?: unknown; icon?: unknown }) =>
      Effect.gen(function*() {
        const hasName = patch.name !== undefined; const hasIcon = patch.icon !== undefined
        if (!hasName && !hasIcon) return yield* new BadRequest({ message: 'Nothing to update' })
        if (hasName && !validName(patch.name)) return yield* new BadRequest({ message: 'Project name is required (max 100 characters)' })
        if (hasIcon && patch.icon !== null && !isLucide(patch.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
        const r = yield* db.run(
          'UPDATE project SET name = CASE WHEN ? THEN ? ELSE name END, icon = CASE WHEN ? THEN ? ELSE icon END, updated_at = ? WHERE id = ?',
          hasName ? 1 : 0, hasName ? (patch.name as string).trim() : null, hasIcon ? 1 : 0, (patch.icon as string | null | undefined) ?? null, Date.now(), id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        return yield* get(id)
      }),

    remove: (id: string) =>
      Effect.gen(function*() {
        const r = yield* db.run('DELETE FROM project WHERE id = ?', id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        return { ok: true as const }
      }),

    addRepo: (id: string, pathIn: unknown) =>
      Effect.gen(function*() {
        yield* get(id)
        const path = yield* validateRepoPath(pathIn)
        const dup = yield* db.get('SELECT 1 AS x FROM project_repo WHERE project_id = ? AND path = ?', id, path)
        if (dup) return yield* new BadRequest({ message: 'Repo is already in this project' })
        const pos = yield* db.get<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM project_repo WHERE project_id = ?', id)
        yield* db.run('INSERT INTO project_repo (project_id, path, position) VALUES (?, ?, ?)', id, path, pos?.n ?? 0)
        yield* touch(id)
        return yield* get(id)
      }),

    removeRepo: (id: string, pathIn: unknown) =>
      Effect.gen(function*() {
        if (typeof pathIn !== 'string') return yield* new BadRequest({ message: 'path is required' })
        const r = yield* db.run('DELETE FROM project_repo WHERE project_id = ? AND path = ?', id, pathIn)
        if (r.changes === 0) return yield* new NotFound({ message: 'Repo not found in project' })
        yield* db.run('DELETE FROM repo_worktree WHERE repo = ?', pathIn)
        wtCache.delete(pathIn)
        yield* touch(id)
        return yield* get(id)
      }),
  }
}

export class Projects extends Context.Service<Projects, ReturnType<typeof makeProjects>>()('piano/services/Projects') {
  static readonly layer = Layer.effect(
    Projects,
    Effect.gen(function*() {
      const { dataDir } = yield* AppConfig
      return Projects.of(makeProjects(yield* Db, dataDir))
    }),
  )
}
