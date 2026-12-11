import { Context, Effect, Layer } from 'effect'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Agent } from '../../shared/types/agent'
import { slug } from '../../app/utils/slug'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { isLucide } from '../utils/icons'
import { canon } from '../utils/git'
import { AppConfig } from './Config'
import { Projects } from './Projects'

interface AgentRow { id: string; name: string; icon: string | null; cwd: string; created_at: number; updated_at: number }

const validName = (n: unknown): n is string => typeof n === 'string' && n.trim().length > 0 && n.trim().length <= 100
const MAX_INSTRUCTIONS = 200_000

export const makeAgents = (
  db: Context.Service.Shape<typeof Db>,
  projects: Pick<ReturnType<typeof import('./Projects').makeProjects>, 'cwds'>,
  dataDir: string,
  chatsCwd: string,
  home = homedir(),
) => {
  const build = (r: AgentRow): Agent => ({ id: r.id, name: r.name, icon: r.icon, cwd: r.cwd, createdAt: r.created_at, updatedAt: r.updated_at })

  const get = (id: string): Effect.Effect<Agent, NotFound | DbError> =>
    Effect.gen(function*() {
      const r = yield* db.get<AgentRow>('SELECT * FROM agent WHERE id = ?', id)
      if (!r) return yield* new NotFound({ message: 'Agent not found' })
      return build(r)
    })

  /** Existing folder under $HOME that is not the Chats folder, a project folder/repo/worktree or another agent's folder. Returns the canonical path. */
  const validateCwd = (p: unknown) =>
    Effect.gen(function*() {
      if (typeof p !== 'string' || !p.startsWith('/')) return yield* new BadRequest({ message: 'Folder must be an absolute path' })
      if (!existsSync(p) || !statSync(p).isDirectory()) return yield* new BadRequest({ message: 'Folder does not exist' })
      const real = realpathSync(resolve(p))
      if (!real.startsWith(canon(home) + sep)) return yield* new BadRequest({ message: 'Folder must be inside your home folder' })
      if ((yield* projects.cwds()).some((c) => canon(c.cwd) === real)) return yield* new BadRequest({ message: 'This folder belongs to a project' })
      if (yield* db.get('SELECT 1 AS x FROM agent WHERE cwd = ?', real)) return yield* new BadRequest({ message: 'This folder is already an agent' })
      return real
    })

  /** Writes AGENTS.md via temp file + rename; an existing one is never overwritten. */
  const writeInstructions = (cwd: string, text: string) =>
    Effect.try({
      try: () => {
        const file = join(cwd, 'AGENTS.md')
        if (existsSync(file)) return
        const tmp = `${file}.${process.pid}.tmp`
        writeFileSync(tmp, text.endsWith('\n') ? text : text + '\n'); renameSync(tmp, file)
      },
      catch: () => new BadRequest({ message: 'Could not write AGENTS.md' }),
    })

  return {
    /**
     * One-time: the Chats folder becomes an ordinary agent ("General", keeps the id `general` so old links stay valid), first in order.
     * Name/icon come from the legacy `general_agent` row. Recorded in `meta`, so deleting it later sticks.
     */
    seedGeneral: (): Effect.Effect<void, DbError> =>
      Effect.gen(function*() {
        if (yield* db.get('SELECT 1 AS x FROM meta WHERE key = ?', 'general_seeded')) return
        const cwd = canon(chatsCwd)
        if (!(yield* db.get('SELECT 1 AS x FROM agent WHERE cwd = ?', cwd))) {
          const old = yield* db.get<{ name: string | null; icon: string | null }>('SELECT name, icon FROM general_agent WHERE id = 1')
          const now = Date.now()
          yield* db.run('INSERT INTO agent (id, name, icon, cwd, position, created_at, updated_at) VALUES (?, ?, ?, ?, -1, ?, ?)', 'general', old?.name ?? 'General', old?.icon ?? null, cwd, now, now)
        }
        yield* db.run("INSERT INTO meta (key, value) VALUES ('general_seeded', '1')")
      }),

    /** Manual order (`position`), then oldest first. */
    list: (): Effect.Effect<Agent[], DbError> =>
      Effect.gen(function*() {
        const rs = yield* db.all<AgentRow>('SELECT * FROM agent ORDER BY position IS NULL, position, created_at, id')
        return rs.map(build)
      }),

    get,

    /** Manual order. */
    reorder: (ids: unknown): Effect.Effect<{ ok: true }, BadRequest | DbError> =>
      Effect.gen(function*() {
        if (!Array.isArray(ids) || ids.length > 500 || ids.some((i) => typeof i !== 'string')) return yield* new BadRequest({ message: 'ids must be an array of strings (max 500)' })
        for (const [i, id] of (ids as string[]).entries()) yield* db.run('UPDATE agent SET position = ? WHERE id = ?', i, id)
        return { ok: true as const }
      }),

    /** Agent whose folder is `cwd` (canonical compare), if any. */
    byCwd: (cwd: string): Effect.Effect<Agent | undefined, DbError> =>
      Effect.gen(function*() {
        const c = canon(cwd)
        const r = yield* db.get<AgentRow>('SELECT * FROM agent WHERE cwd = ?', c)
        return r ? build(r) : undefined
      }),

    create: (b: { name?: unknown; icon?: unknown; cwd?: unknown; instructions?: unknown }): Effect.Effect<Agent, BadRequest | NotFound | DbError> =>
      Effect.gen(function*() {
        if (!validName(b.name)) return yield* new BadRequest({ message: 'Agent name is required (max 100 characters)' })
        if (b.icon != null && !isLucide(b.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
        if (b.instructions != null && (typeof b.instructions !== 'string' || b.instructions.length > MAX_INSTRUCTIONS))
          return yield* new BadRequest({ message: 'Instructions must be text (max 200000 characters)' })
        const name = b.name.trim()
        let cwd: string
        let made = false
        if (b.cwd == null) {
          const s = slug(name)
          if (!s) return yield* new BadRequest({ message: 'Name needs letters or digits to make a folder' })
          const root = join(canon(dataDir), 'agents')
          const dir = join(root, s)
          if (existsSync(dir)) return yield* new BadRequest({ message: 'A folder for this name already exists; use the existing folder' })
          yield* Effect.try({
            try: () => { mkdirSync(root, { recursive: true }); mkdirSync(dir) },
            catch: () => new BadRequest({ message: 'Could not create the agent folder' }),
          })
          cwd = canon(dir); made = true
        } else {
          cwd = yield* validateCwd(b.cwd)
        }
        const id = randomUUID(); const now = Date.now()
        const saved = Effect.gen(function*() {
          if (typeof b.instructions === 'string' && b.instructions.trim()) yield* writeInstructions(cwd, b.instructions)
          yield* db.run('INSERT INTO agent (id, name, icon, cwd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, name, (b.icon as string | null | undefined) ?? null, cwd, now, now)
        })
        // a folder we just made is ours to clean up on failure
        yield* made ? saved.pipe(Effect.tapError(() => Effect.sync(() => rmSync(cwd, { recursive: true, force: true })))) : saved
        return yield* get(id)
      }),

    /** Patch name and/or icon (null resets). */
    update: (id: string, patch: { name?: unknown; icon?: unknown }): Effect.Effect<Agent, BadRequest | NotFound | DbError> =>
      Effect.gen(function*() {
        const hasName = patch.name !== undefined; const hasIcon = patch.icon !== undefined
        if (!hasName && !hasIcon) return yield* new BadRequest({ message: 'Nothing to update' })
        if (hasName && !validName(patch.name)) return yield* new BadRequest({ message: 'Agent name is required (max 100 characters)' })
        if (hasIcon && patch.icon !== null && !isLucide(patch.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
        const r = yield* db.run(
          'UPDATE agent SET name = CASE WHEN ? THEN ? ELSE name END, icon = CASE WHEN ? THEN ? ELSE icon END, updated_at = ? WHERE id = ?',
          hasName ? 1 : 0, hasName ? (patch.name as string).trim() : null, hasIcon ? 1 : 0, (patch.icon as string | null | undefined) ?? null, Date.now(), id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Agent not found' })
        return yield* get(id)
      }),

    /** Deletes the DB row only; the folder is never touched. */
    remove: (id: string): Effect.Effect<{ ok: true }, BadRequest | NotFound | DbError> =>
      Effect.gen(function*() {
        const r = yield* db.run('DELETE FROM agent WHERE id = ?', id)
        if (r.changes === 0) return yield* new NotFound({ message: 'Agent not found' })
        return { ok: true as const }
      }),
  }
}

export class Agents extends Context.Service<Agents, ReturnType<typeof makeAgents>>()('piano/services/Agents') {
  static readonly layer = Layer.effect(
    Agents,
    Effect.gen(function*() {
      const { dataDir, chatsCwd } = yield* AppConfig
      const agents = makeAgents(yield* Db, yield* Projects, dataDir, chatsCwd)
      yield* agents.seedGeneral()
      return Agents.of(agents)
    }),
  )
}
