import { Context, Effect, Layer } from 'effect'
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { isSidebarAgent, type Agent, type AgentInput } from '../../shared/types/agent'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { isLucide } from '../utils/icons'
import { canon } from '../utils/git'
import { resolveUnderRoot } from '../utils/dirs'
import { AppConfig } from './Config'
import { PiConfig, readAgentsFile } from './PiConfig'
import { Projects } from './Projects'

/** Always allowed when an agent sets `tools` (pi ignores names it has not registered, e.g. without piano's extension). */
const PIANO_TOOLS = ['new_chat', 'send_chat', 'list_targets', 'list_chats', 'questionnaire']

/**
 * Agents are pi's agent files (`<agentDir>/agents/*.md`, via PiConfig); piano adds only the sidebar order (`agent_order`).
 * `byCwd`/`list` give the effective canonical `folder`.
 */
export const makeAgents = (
  db: Context.Service.Shape<typeof Db>,
  cfg: Pick<ReturnType<typeof import('./PiConfig').makePiConfig>, 'agents' | 'generation' | 'writeFileAtomic'>,
  projects: Pick<ReturnType<typeof import('./Projects').makeProjects>, 'cwds' | 'list'>,
  dataDir: string,
  home = homedir(),
) => {
  const base = join(canon(dataDir), 'agents')
  const withFolder = (a: Agent): Agent => ({ ...a, folder: a.cwd ? canon(a.cwd) : join(base, a.id) })
  /** AGENTS.md is read only where its text is returned (get/create/update); `list()` leaves `instructions` empty (the editor loads it per folder via `instructionsAt`). */
  const withText = (a: Agent): Agent => ({ ...a, instructions: readAgentsFile(a.folder) })

  const list = (): Effect.Effect<Agent[], DbError> =>
    Effect.gen(function* () {
      const files = (yield* cfg.agents.list()).map(withFolder)
      const pos = new Map(
        (yield* db.all<{ name: string; position: number }>('SELECT name, position FROM agent_order')).map((r) => [
          r.name,
          r.position,
        ]),
      )
      return files.sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || a.id.localeCompare(b.id))
    })

  /** Absolute existing folder, realpath under $HOME, not a project folder/worktree, not another agent's folder. Returns the canonical path. */
  const validateCwd = (p: unknown, self?: string) =>
    Effect.gen(function* () {
      if (typeof p !== 'string' || !p.startsWith('/'))
        return yield* new BadRequest({ message: 'Folder must be an absolute path' })
      if (!existsSync(p) || !statSync(p).isDirectory())
        return yield* new BadRequest({ message: 'Folder does not exist' })
      const real = realpathSync(resolve(p))
      if (!real.startsWith(canon(home) + sep))
        return yield* new BadRequest({ message: 'Folder must be inside your home folder' })
      if (
        (yield* projects.cwds()).some((c) => canon(c.cwd) === real) ||
        (yield* projects.list()).some((q) => canon(q.path) === real)
      )
        return yield* new BadRequest({ message: 'This folder belongs to a project' })
      if ((yield* list()).some((a) => a.id !== self && !a.error && a.folder === real))
        return yield* new BadRequest({ message: 'This folder is already an agent' })
      return real
    })

  /** Canonicalises `cwd`, checks the icon; the rest is PiConfig's validation. */
  const prepare = (b: Partial<AgentInput>, self?: string) =>
    Effect.gen(function* () {
      if (b.icon != null && !isLucide(b.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
      return { ...b, ...(b.cwd ? { cwd: yield* validateCwd(b.cwd, self) } : {}) }
    })

  /** Writes <folder>/AGENTS.md when `text` was sent, is non-empty or clears an existing file, and differs; never creates an empty file. */
  const writeInstructions = (a: Agent, text: string | undefined) =>
    text === undefined || text === a.instructions || (!text && !existsSync(join(a.folder, 'AGENTS.md')))
      ? Effect.succeed(a)
      : Effect.try({
          try: () => {
            cfg.writeFileAtomic(join(a.folder, 'AGENTS.md'), text)
            return { ...a, instructions: text }
          },
          catch: () => new BadRequest({ message: 'Could not write AGENTS.md' }),
        })

  return {
    /** Every agent file (broken ones carry `error`): manual order, then name. */
    list,

    get: (id: string): Effect.Effect<Agent, NotFound | DbError> =>
      cfg.agents.get(id).pipe(Effect.map((a: Agent) => withText(withFolder(a)))),

    /** The AGENTS.md text the editor shows for a folder ('' when missing): `cwd` (absolute, realpath under $HOME) or `agent` = the default folder of that agent name. */
    instructionsAt: (cwd: unknown, agent?: unknown): Effect.Effect<string, BadRequest> =>
      Effect.try({
        try: () => {
          if (typeof cwd !== 'string' || !cwd) {
            if (typeof agent !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(agent)) return ''
            return readAgentsFile(join(base, agent))
          }
          if (!cwd.startsWith('/')) throw new BadRequest({ message: 'Folder must be an absolute path' })
          let real: string
          try {
            real = resolveUnderRoot(cwd, home)
          } catch (e) {
            if (e instanceof BadRequest) throw e
            return '' // folder missing
          }
          return readAgentsFile(real)
        },
        catch: (e) => (e instanceof BadRequest ? e : new BadRequest({ message: 'Could not read AGENTS.md' })),
      }),

    /** The sidebar agent whose folder is `cwd` (canonical compare), if any. */
    byCwd: (cwd: string): Effect.Effect<Agent | undefined, DbError> =>
      list().pipe(Effect.map((l) => l.find((a) => isSidebarAgent(a) && a.folder === canon(cwd)))),

    /** What a process spawned for `a` (undefined = a project folder) was configured with: pi-config generation (the folder's AGENTS.md is tracked by Chats). Differs → an idle process is released. */
    stamp: () => `${cfg.generation()}`,

    /** Extra pi args for a pooled spawn in `cwd`: its `tools` allow-list plus piano's own tools. */
    spawnArgs: (cwd: string): Effect.Effect<string[], DbError | BadRequest> =>
      Effect.gen(function* () {
        const a = (yield* list()).find((x) => isSidebarAgent(x) && x.folder === canon(cwd))
        if (!a) return []
        // default folder (no `cwd` key) is created on the first spawn
        if (!a.cwd)
          yield* Effect.try({
            try: () => mkdirSync(a.folder, { recursive: true }),
            catch: () => new BadRequest({ message: 'Could not create the agent folder' }),
          })
        const args: string[] = []
        if (a.tools) {
          args.push('--tools', [...new Set([...a.tools, ...PIANO_TOOLS])].join(','))
        }
        return args
      }),

    /** Manual order: every id once, in order. */
    reorder: (ids: unknown): Effect.Effect<{ ok: true }, BadRequest | DbError> =>
      Effect.gen(function* () {
        if (
          !Array.isArray(ids) ||
          ids.length > 500 ||
          ids.some((i) => typeof i !== 'string') ||
          new Set(ids).size !== ids.length
        )
          return yield* new BadRequest({ message: 'ids must be an array of unique strings (max 500)' })
        yield* db.run('DELETE FROM agent_order')
        for (const [i, id] of (ids as string[]).entries())
          yield* db.run('INSERT INTO agent_order (name, position) VALUES (?, ?)', id, i)
        return { ok: true as const }
      }),

    create: (b: Partial<AgentInput>) =>
      prepare(b).pipe(
        Effect.flatMap((x) => cfg.agents.create(x)),
        Effect.map((a) => withText(withFolder(a))),
        // an existing AGENTS.md with no instructions sent is adopted as is; a differing one is overwritten (the editor showed it)
        Effect.flatMap((a) =>
          writeInstructions(a, b.instructions || undefined).pipe(
            // no stuck half-created agent: drop the new file so the same save can be retried
            Effect.tapError(() => cfg.agents.remove(a.id).pipe(Effect.ignore)),
          ),
        ),
      ),

    /** Replaces the managed keys (and the body / AGENTS.md when sent); a new name renames the file and its order row. */
    update: (id: string, b: Partial<AgentInput>) =>
      Effect.gen(function* () {
        let x = yield* prepare(b, id)
        // a new name moves the default folder (DATA_DIR/agents/<id>): pin the old one so its chats stay
        const old = join(base, id)
        if (!x.cwd && b.name !== id && existsSync(old)) x = { ...x, cwd: old }
        const a = withText(withFolder(yield* cfg.agents.update(id, x)))
        // before the AGENTS.md write: a failed write must not lose the order
        if (a.id !== id) yield* db.run('UPDATE agent_order SET name = ? WHERE name = ?', a.id, id)
        // the folder written is the saved one (a changed `cwd` included), i.e. the one the editor showed
        return yield* writeInstructions(a, b.instructions)
      }),

    /** The file only; the folder and its sessions stay (hidden). */
    remove: (id: string) =>
      Effect.gen(function* () {
        const r = yield* cfg.agents.remove(id)
        yield* db.run('DELETE FROM agent_order WHERE name = ?', id)
        return r
      }),
  }
}

export class Agents extends Context.Service<Agents, ReturnType<typeof makeAgents>>()('piano/services/Agents') {
  static readonly layer = Layer.effect(
    Agents,
    Effect.gen(function* () {
      const { dataDir } = yield* AppConfig
      return Agents.of(makeAgents(yield* Db, yield* PiConfig, yield* Projects, dataDir))
    }),
  )
}
