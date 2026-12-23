import { Context, Effect, Layer } from 'effect'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import type { Project } from '../../shared/types/project'
import { AppConfig } from './Config'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { isLucide } from '../utils/icons'
import { canon, type Exec, GitExec, listWorktrees, toplevel, type WorktreeEntry } from '../utils/git'
import { Sessions } from './Sessions'
import { listFiles } from '../utils/sessionFile'

/** Any session file in `dir`? Fail-safe: a missing dir means none (listFiles), any other error counts as "has some" so rows are never forgotten by mistake. */
export const hasSessionFiles = (dir: string, list: (d: string) => Promise<string[]> = listFiles) =>
  Effect.tryPromise(() => list(dir)).pipe(
    Effect.map((f) => f.length > 0),
    Effect.orElseSucceed(() => true),
  )

interface ProjectRow {
  path: string
  name: string | null
  icon: string | null
  position: number | null
  git: number
}

const validName = (n: unknown): n is string => typeof n === 'string' && n.trim().length > 0 && n.trim().length <= 100

/** git = `real` is itself a git top-level (not a subfolder of a repo). */
const isGitTop = (real: string) => toplevel(real).pipe(Effect.map((top) => !!top && canon(top) === real))

/** Absolute, existing folder strictly under `home` (symlinks resolved), not `dataDir` or anything inside it. Returns the canonical path and whether it is a git top-level. */
const validateProjectPath = (
  p: unknown,
  home = homedir(),
  dataDir?: string,
): Effect.Effect<{ path: string; git: boolean }, BadRequest> =>
  Effect.gen(function* () {
    if (typeof p !== 'string' || !p.startsWith('/'))
      return yield* new BadRequest({ message: 'Project path must be absolute' })
    if (!existsSync(p) || !statSync(p).isDirectory())
      return yield* new BadRequest({ message: 'Project path does not exist' })
    const real = realpathSync(resolve(p))
    if (!real.startsWith(canon(home) + sep))
      return yield* new BadRequest({ message: 'Project must be inside your home folder' })
    if (dataDir) {
      const d = canon(dataDir)
      if (real === d || real.startsWith(d + sep))
        return yield* new BadRequest({ message: 'The data folder cannot be a project' })
    }
    return { path: real, git: yield* isGitTop(real) }
  })

/** `project` = the registered project path; `cwd === project` is its main checkout (`head` = its branch), otherwise a worktree (`branch`). */
export type KnownCwd = {
  cwd: string
  project: string
  branch?: string
  head?: string
  sha?: string
  missing?: true
}

export const makeProjects = (
  db: Context.Service.Shape<typeof Db>,
  gitExec?: Exec,
  opts: { home?: string; dataDir?: string; hasSessions?: (cwd: string) => Effect.Effect<boolean> } = {},
) => {
  const withGit = <A, E>(e: Effect.Effect<A, E>) => (gitExec ? Effect.provideService(e, GitExec, gitExec) : e)
  const build = (r: ProjectRow): Project => ({
    path: r.path,
    name: r.name || basename(r.path),
    icon: r.icon,
    position: r.position ?? 0,
    git: !!r.git,
  })
  /** A folder added before `git init` is stored as git=0: upgrade it on read. `.git` guard: reads are polled. */
  const refresh = (r: ProjectRow) =>
    Effect.gen(function* () {
      if (r.git || !existsSync(join(r.path, '.git')) || !(yield* withGit(isGitTop(r.path)))) return r
      // a failed write must not fail the read; the next read retries
      yield* db.run('UPDATE project_folder SET git = 1 WHERE path = ?', r.path).pipe(Effect.ignore)
      return { ...r, git: 1 }
    })
  const rows = () =>
    db
      .all<ProjectRow>('SELECT * FROM project_folder ORDER BY position, path')
      .pipe(Effect.flatMap((rs) => Effect.forEach(rs, refresh, { concurrency: 4 })))
  const row = (path: string) =>
    Effect.gen(function* () {
      const r = yield* db.get<ProjectRow>('SELECT * FROM project_folder WHERE path = ?', path)
      return r && (yield* refresh(r))
    })

  const get = (path: string): Effect.Effect<Project, NotFound | DbError> =>
    Effect.gen(function* () {
      const r = yield* row(path)
      if (!r) return yield* new NotFound({ message: 'Project not found' })
      return build(r)
    })

  const rememberWorktree = (project: string, path: string, branch: string) =>
    db.run(
      'INSERT INTO repo_worktree (repo, path, branch) VALUES (?, ?, ?) ON CONFLICT(repo, path) DO UPDATE SET branch = excluded.branch',
      project,
      path,
      branch,
    )

  // shortcut: 10 s cache, drop if lists feel stale
  const hasSessions = opts.hasSessions ?? (() => Effect.succeed(true))
  const wtCache = new Map<
    string,
    { at: number; main?: string; mainSha?: string; list: { path: string; branch: string; sha?: string }[] }
  >()
  /** Live `git worktree list` (cached, remembered) merged with the remembered ones. */
  const worktreesOf = (project: string) =>
    Effect.gen(function* () {
      const hit = wtCache.get(project)
      let live = hit && Date.now() - hit.at < 10_000 ? hit : undefined
      if (!live) {
        // failures are cached too (empty list) so a broken repo isn't re-spawned on every poll
        const r = yield* withGit(listWorktrees(project)).pipe(
          Effect.orElseSucceed(() => ({ list: [] as WorktreeEntry[] })),
        )
        // prunable = git lost the folder: not live, not remembered
        const list = r.list.filter((w) => !w.prunable)
        live = { at: Date.now(), ...r, list }
        wtCache.set(project, live)
        for (const w of list) yield* rememberWorktree(project, w.path, w.branch)
        const liveSet = new Set(list.map((w) => w.path))
        const rows = yield* db.all<{ path: string }>('SELECT path FROM repo_worktree WHERE repo = ?', project)
        for (const s of rows)
          if (!liveSet.has(s.path) && !existsSync(s.path) && !(yield* hasSessions(s.path)))
            yield* db.run('DELETE FROM repo_worktree WHERE repo = ? AND path = ?', project, s.path)
      }
      const saved: { path: string; branch: string; sha?: string }[] = yield* db.all<{ path: string; branch: string }>(
        'SELECT path, branch FROM repo_worktree WHERE repo = ? ORDER BY rowid',
        project,
      )
      const seen = new Set<string>()
      return {
        main: live?.main,
        mainSha: live?.mainSha,
        list: [...(live?.list ?? []), ...saved].filter((w) => !seen.has(w.path) && !!seen.add(w.path)),
      }
    })

  const cwds = (): Effect.Effect<KnownCwd[], DbError> =>
    Effect.gen(function* () {
      const rs = (yield* rows()).filter((r) => r.git)
      const per = yield* Effect.forEach(
        rs,
        (r) =>
          worktreesOf(r.path).pipe(
            Effect.map(({ main, mainSha, list }): KnownCwd[] => [
              { cwd: r.path, project: r.path, ...(main && { head: main }), ...(mainSha && { sha: mainSha }) },
              ...list.map((w) => ({
                cwd: w.path,
                project: r.path,
                branch: w.branch,
                ...(w.sha && { sha: w.sha }),
                ...(existsSync(w.path) ? {} : { missing: true as const }),
              })),
            ]),
          ),
        { concurrency: 4 },
      )
      return per.flat()
    })

  return {
    rememberWorktree,
    /** Drops the cached worktree list and branches of `project`. */
    forget: (project: string) =>
      Effect.sync(() => {
        wtCache.delete(project)
      }),
    /** Every registered git project and its worktrees (display / trust boundary for git routes; non-git projects are never listed). */
    cwds,

    /** Project owning `cwd` as its folder (no `branch`) or as one of its worktrees (`branch` set). */
    byCwd: (cwdIn: string): Effect.Effect<{ project: Project; branch?: string } | undefined, DbError> =>
      Effect.gen(function* () {
        const cwd = resolve(cwdIn)
        const own = yield* row(cwd)
        if (own) return { project: build(own) }
        const wt = (yield* cwds()).find((c) => c.cwd === cwd && c.branch)
        const repo = wt && (yield* row(wt.project))
        return wt && repo ? { project: build(repo), branch: wt.branch } : undefined
      }),

    list: (): Effect.Effect<Project[], DbError> => rows().pipe(Effect.map((rs) => rs.map(build))),
    get,

    create: (b: {
      path?: unknown
      name?: unknown
      icon?: unknown
    }): Effect.Effect<Project, BadRequest | NotFound | DbError> =>
      Effect.gen(function* () {
        const { path, git } = yield* withGit(validateProjectPath(b.path, opts.home, opts.dataDir))
        if (b.name != null && !validName(b.name))
          return yield* new BadRequest({ message: 'Project name must be 1-100 characters' })
        if (b.icon != null && !isLucide(b.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
        if (yield* db.get('SELECT 1 AS x FROM project_folder WHERE path = ?', path))
          return yield* new BadRequest({ message: 'Project is already added' })
        const pos = yield* db.get<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM project_folder')
        yield* db.run(
          'INSERT INTO project_folder (path, name, icon, position, git) VALUES (?, ?, ?, ?, ?)',
          path,
          typeof b.name === 'string' ? b.name.trim() : basename(path),
          (b.icon as string | null | undefined) ?? null,
          pos?.n ?? 0,
          git ? 1 : 0,
        )
        return yield* get(path)
      }),

    /** Patch name and/or icon (null resets the icon). `path` is the stored (canonical) path. */
    update: (
      path: string,
      patch: { name?: unknown; icon?: unknown },
    ): Effect.Effect<Project, BadRequest | NotFound | DbError> =>
      Effect.gen(function* () {
        const hasName = patch.name !== undefined
        const hasIcon = patch.icon !== undefined
        if (!hasName && !hasIcon) return yield* new BadRequest({ message: 'Nothing to update' })
        if (hasName && !validName(patch.name))
          return yield* new BadRequest({ message: 'Project name must be 1-100 characters' })
        if (hasIcon && patch.icon !== null && !isLucide(patch.icon))
          return yield* new BadRequest({ message: 'Unknown icon' })
        const r = yield* db.run(
          'UPDATE project_folder SET name = CASE WHEN ? THEN ? ELSE name END, icon = CASE WHEN ? THEN ? ELSE icon END WHERE path = ?',
          hasName ? 1 : 0,
          hasName ? (patch.name as string).trim() : null,
          hasIcon ? 1 : 0,
          (patch.icon as string | null | undefined) ?? null,
          path,
        )
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        return yield* get(path)
      }),

    remove: (path: string): Effect.Effect<{ ok: true }, NotFound | DbError> =>
      Effect.gen(function* () {
        const r = yield* db.run('DELETE FROM project_folder WHERE path = ?', path)
        if (r.changes === 0) return yield* new NotFound({ message: 'Project not found' })
        yield* db.run('DELETE FROM repo_worktree WHERE repo = ?', path)
        wtCache.delete(path)
        return { ok: true as const }
      }),

    /** `paths` must be exactly the registered projects, in the new order. */
    reorder: (paths: unknown): Effect.Effect<{ ok: true }, BadRequest | DbError> =>
      Effect.gen(function* () {
        const have = (yield* rows()).map((r) => r.path)
        if (
          !Array.isArray(paths) ||
          paths.length !== have.length ||
          new Set(paths).size !== have.length ||
          !paths.every((p) => have.includes(p))
        )
          return yield* new BadRequest({ message: 'paths must list every project exactly once' })
        for (const [i, p] of (paths as string[]).entries())
          yield* db.run('UPDATE project_folder SET position = ? WHERE path = ?', i, p)
        return { ok: true as const }
      }),
  }
}

export class Projects extends Context.Service<Projects, ReturnType<typeof makeProjects>>()('piano/services/Projects') {
  static readonly layer = Layer.effect(
    Projects,
    Effect.gen(function* () {
      const sessions = yield* Sessions
      return Projects.of(
        makeProjects(yield* Db, undefined, {
          dataDir: (yield* AppConfig).dataDir,
          hasSessions: (cwd) => hasSessionFiles(sessions.dirFor(cwd)),
        }),
      )
    }),
  )
}
