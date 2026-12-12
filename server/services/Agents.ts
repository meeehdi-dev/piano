import { Context, Effect, Layer } from 'effect'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { isSidebarAgent, type Agent, type AgentInput } from '../../shared/types/agent'
import { Db, type DbError } from './Db'
import { BadRequest, NotFound } from './Errors'
import { isLucide } from '../utils/icons'
import { canon } from '../utils/git'
import { AppConfig } from './Config'
import { PiConfig } from './PiConfig'
import { Projects } from './Projects'

/** Always allowed when an agent sets `tools` (pi ignores names it has not registered, e.g. without piano's extension). */
const PIANO_TOOLS = ['new_chat', 'send_chat', 'questionnaire']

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

  const hash = (a: Agent) =>
    createHash('sha1')
      .update(JSON.stringify([a.instructions, a.tools]))
      .digest('hex')
      .slice(0, 12)

  return {
    /** Every agent file (broken ones carry `error`): manual order, then name. */
    list,

    get: (id: string): Effect.Effect<Agent, NotFound | DbError> => cfg.agents.get(id).pipe(Effect.map(withFolder)),

    /** The sidebar agent whose folder is `cwd` (canonical compare), if any. */
    byCwd: (cwd: string): Effect.Effect<Agent | undefined, DbError> =>
      list().pipe(Effect.map((l) => l.find((a) => isSidebarAgent(a) && a.folder === canon(cwd)))),

    /** What a process spawned for `a` (undefined = a project folder) was configured with: pi-config generation + the agent's body/tools. Differs → an idle process is released. */
    stamp: (a?: Agent) => `${cfg.generation()}${a ? `:${hash(a)}` : ''}`,

    /** Extra pi args for a pooled spawn in `cwd`: the agent's body as `--append-system-prompt <file>` and its `tools` allow-list plus piano's own tools. */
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
        if (a.instructions.trim()) {
          const file = join(dataDir, 'agent-prompts', `${a.id}.md`)
          yield* Effect.try({
            try: () => cfg.writeFileAtomic(file, a.instructions + '\n'),
            catch: () => new BadRequest({ message: 'Could not write the agent prompt' }),
          })
          args.push('--append-system-prompt', file)
        }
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
        Effect.map(withFolder),
      ),

    /** Replaces the managed keys and the body; a new name renames the file and its order row. */
    update: (id: string, b: Partial<AgentInput>) =>
      Effect.gen(function* () {
        let x = yield* prepare(b, id)
        // a new name moves the default folder (DATA_DIR/agents/<id>): pin the old one so its chats stay
        const old = join(base, id)
        if (!x.cwd && b.name !== id && existsSync(old)) x = { ...x, cwd: old }
        const a = withFolder(yield* cfg.agents.update(id, x))
        if (a.id !== id) yield* db.run('UPDATE agent_order SET name = ? WHERE name = ?', a.id, id)
        return a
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
