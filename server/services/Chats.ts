import { Context, Effect, Layer, Queue, Stream } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync, watch as fsWatch } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type {
  ChatDetail,
  ChatDialog,
  ChatEntriesPage,
  ChatModel,
  ChatRef,
  ChatStatus,
  ChatSummary,
  ChatUpdate,
  ModelsResponse,
} from '../../shared/types/chat'
import { firstLine, pageOf, stripFrom, type SessionView } from '../utils/sessionFile'
import { DETACHED } from '../../shared/types/project'
import { chatIdOf, chatToken } from '../../shared/utils/chatRefs'
import { promptHistory } from '../../shared/utils/history'
import { AppConfig } from './Config'
import { Agents } from './Agents'
import { readAgentsFile } from './PiConfig'
import { isSidebarAgent, type Agent } from '../../shared/types/agent'
import { Db } from './Db'
import { BadRequest, Conflict, NotFound } from './Errors'
import { Pi, PiError, piEffect, type PiApi, type PiEvent } from './Pi'
import { Projects } from './Projects'
import { knownRepo } from '../utils/knownCwd'
import { isLucide } from '../utils/icons'
import { listTargets, resolveTarget } from '../utils/targets'
import { TrustRequired } from './Trust'
import {
  addWorktree,
  canon,
  checkBranch,
  deleteBranch,
  type Exec,
  GitExec,
  isMerged,
  isWorktreeOf,
  listWorktrees,
  removeWorktree,
  switchBranch as gitSwitch,
} from '../utils/git'
import { Sessions } from './Sessions'
import { Terminals } from './Terminals'

interface Loc {
  file: string
  cwd: string
}
/** A chat piano just created whose file pi has not written yet. */
interface Pending extends Loc {
  text: string
  model: ChatModel | null
  createdAt: number
}

const PENDING_TTL_MS = 3 * 60_000
/** Consecutive agent-to-agent messages without the owner before a confirm card. */
const HOP_CAP = 10
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** `blocked` = dialog pending; `running` = piano streaming; `done` = reply newer than seen. */
export const computeStatus = (a: {
  running: boolean
  blocked: boolean
  lastAssistantAt?: number
  seenAt?: number
}): ChatStatus =>
  a.blocked
    ? 'blocked'
    : a.running
      ? 'running'
      : a.lastAssistantAt !== undefined && a.seenAt !== undefined && a.lastAssistantAt > a.seenAt
        ? 'done'
        : 'idle'

const str = (v: unknown, what: string, max = 200_000) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new BadRequest({ message: `${what} is required` })
  return v
}
const need = <A>(f: () => A) =>
  Effect.try({ try: f, catch: (e) => (e instanceof BadRequest ? e : new BadRequest({ message: 'Invalid request' })) })

const parseModel = (v: unknown) =>
  need((): ChatModel | undefined => {
    if (v === undefined || v === null) return undefined
    const m = v as Record<string, unknown>
    const provider = str(m.provider, 'provider', 200)
    const modelId = str(m.modelId, 'modelId', 200)
    return m.thinkingLevel === undefined || m.thinkingLevel === null
      ? { provider, modelId }
      : { provider, modelId, thinkingLevel: str(m.thinkingLevel, 'thinkingLevel', 50) }
  })

export interface MakeChatsDeps {
  db: Context.Service.Shape<typeof Db>
  sessions: Context.Service.Shape<typeof Sessions>
  pi: PiApi
  projects: Context.Service.Shape<typeof Projects>
  agents: Pick<Context.Service.Shape<typeof Agents>, 'list' | 'byCwd' | 'stamp'>
  chatsCwd: string
  /** Worktrees live in `<dataDir>/worktrees/<repo name>/<branch>`. */
  dataDir: string
  /** Defaults to macOS `/usr/bin/trash` (what pi's /resume uses). */
  trashBin?: string
  /** Git runner (tests inject a fake). */
  gitExec?: Exec
  terminals?: Pick<Context.Service.Shape<typeof Terminals>, 'has' | 'kill' | 'move'>
}

const UPSERT_ACTIVE = 'INSERT INTO chat_active (session_id, at) VALUES (?, ?) ON CONFLICT(session_id) DO NOTHING' // a send to an active chat keeps its place; create / re-activation lands on top
const UPSERT_SEEN =
  'INSERT INTO session_seen (session_id, seen_at) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET seen_at = excluded.seen_at'

export const makeChats = (d: MakeChatsDeps) => {
  const { db, sessions, pi, projects, agents } = d
  const chatsCwd = resolve(d.chatsCwd)
  const trashBin = d.trashBin ?? '/usr/bin/trash'
  const withGit = <A, E>(e: Effect.Effect<A, E>) => (d.gitExec ? Effect.provideService(e, GitExec, d.gitExec) : e)

  const pending = new Map<string, Pending>()
  const located = new Map<string, Loc>()
  /** File size our process last left behind; a different size when idle = another writer appended. */
  const lastSize = new Map<string, number>()
  /** Folder AGENTS.md text + agent config stamp (pi-config generation, body/tools) an agent-folder process was spawned with (pi reads them only at startup). */
  const agentsSeen = new Map<string, string>()
  const tracked = new Set<string>()
  /** requestId → response: a retried POST must not prompt twice. */
  const answers = new Map<string, { disposition: string }>()

  const sizeOf = (file: string) =>
    Effect.promise(() =>
      stat(file).then(
        (s) => s.size,
        () => 0,
      ),
    )
  const remember = (file: string) => sizeOf(file).pipe(Effect.tap((n) => Effect.sync(() => lastSize.set(file, n))))

  // ---- lookup -------------------------------------------------------------------------------

  interface Known {
    cwd: string
    project?: string
    branch?: string
    missing?: true
    agent?: string
  }

  /** Agent folders + every project folder and its worktrees. Anything else (deleted agents/projects) is hidden. */
  const knownCwds: Effect.Effect<Known[]> = Effect.gen(function* () {
    const ps = yield* projects.list().pipe(Effect.orElseSucceed(() => []))
    const wts = (yield* projects.cwds().pipe(Effect.orElseSucceed(() => []))).filter((c) => c.branch)
    const l: Known[] = [
      ...ps.map((p): Known => ({ cwd: p.path, project: p.path })),
      ...wts.map((c): Known => ({
        cwd: c.cwd,
        project: c.project,
        branch: c.branch,
        ...(c.missing ? { missing: true as const } : {}),
      })),
    ]
    const ag = yield* agents.list().pipe(Effect.orElseSucceed(() => [] as Agent[]))
    const taken = new Set(l.map((c) => c.cwd))
    return [
      ...l,
      ...ag
        .filter((a) => isSidebarAgent(a) && !taken.has(a.folder))
        .map((a): Known => ({ cwd: a.folder, agent: a.id })),
    ]
  })

  /** A pending chat whose file never appeared (prompt failed or was handled elsewhere) must not linger. */
  const expirePending = () => {
    for (const [id, p] of pending)
      if (Date.now() - p.createdAt > PENDING_TTL_MS && !existsSync(p.file)) {
        pending.delete(id)
        located.delete(id)
      }
  }

  const locate = (id: string): Effect.Effect<Loc, NotFound> =>
    Effect.gen(function* () {
      if (!SAFE_ID.test(id)) return yield* new NotFound({ message: 'Chat not found' })
      expirePending()
      const hit = located.get(id)
      if (hit && existsSync(hit.file)) return hit
      located.delete(id)
      const p = pending.get(id)
      if (p) {
        if (existsSync(p.file)) pending.delete(id)
        return { file: p.file, cwd: p.cwd }
      }
      for (const { cwd } of yield* knownCwds) {
        const file = yield* sessions.find(cwd, id).pipe(Effect.option)
        if (file._tag === 'Some') {
          const loc = { file: file.value, cwd }
          located.set(id, loc)
          return loc
        }
      }
      return yield* new NotFound({ message: 'Chat not found' })
    })

  const synthView = (id: string, p: Pending): SessionView => ({
    path: [],
    messages: [],
    info: {
      id,
      cwd: p.cwd,
      title: firstLine(p.text) || 'New chat',
      model: p.model,
      createdAt: p.createdAt,
      updatedAt: p.createdAt,
      contextTokens: 0,
    },
  })

  const readView = (id: string, loc: Loc): Effect.Effect<SessionView, NotFound> =>
    sessions.read(loc.file).pipe(
      Effect.catch((e) => {
        const p = pending.get(id)
        return p ? Effect.succeed(synthView(id, p)) : Effect.fail(e)
      }),
    )

  const followView = (id: string, loc: Loc, prev?: SessionView) =>
    sessions.follow(loc.file, prev).pipe(
      Effect.catch((e) => {
        const p = pending.get(id)
        return p
          ? Effect.succeed({ view: synthView(id, p), changed: [] as SessionView['messages'], reset: false })
          : Effect.fail(e)
      }),
    )

  // ---- ownership & status ----------------------------------------------------------------------

  const seenMap = db.all<{ session_id: string; seen_at: number }>('SELECT session_id, seen_at FROM session_seen').pipe(
    Effect.map((rows) => new Map(rows.map((r) => [r.session_id, r.seen_at]))),
    Effect.orElseSucceed(() => new Map<string, number>()),
  )

  const iconMap = db.all<{ session_id: string; icon: string }>('SELECT session_id, icon FROM chat_icon').pipe(
    Effect.map((rows) => new Map(rows.map((r) => [r.session_id, r.icon]))),
    Effect.orElseSucceed(() => new Map<string, string>()),
  )

  const activeSet = db.all<{ session_id: string; at: number }>('SELECT session_id, at FROM chat_active').pipe(
    Effect.map((rows) => new Map(rows.map((r) => [r.session_id, r.at]))),
    Effect.orElseSucceed(() => new Map<string, number>()),
  )

  const statusFor = (file: string, lastAssistantAt?: number, seenAt?: number): ChatStatus => {
    const live = pi.live(file)
    return computeStatus({
      running: live.status === 'running',
      blocked: !!live.dialogs.length,
      lastAssistantAt,
      seenAt,
    })
  }

  // ---- list / get / entries ---------------------------------------------------------------------

  const list = (projectPath?: string) =>
    Effect.gen(function* () {
      const all = yield* knownCwds
      if (projectPath) yield* projects.get(projectPath) // NotFound for an unknown project
      const known = projectPath ? all.filter((k) => k.project === projectPath) : all
      const tag = (cwd: string) => {
        const k = known.find((x) => x.cwd === cwd)
        return {
          cwd,
          ...(k?.agent ? { agent: k.agent } : {}),
          ...(k?.project ? { project: k.project } : {}),
          ...(k?.branch ? { branch: k.branch } : {}),
          ...(k?.missing ? { missing: true as const } : {}),
        }
      }
      const cwds = known.map((k) => k.cwd)
      expirePending()
      const seen = yield* seenMap
      const icons = yield* iconMap
      const active = yield* activeSet
      const infos = (yield* Effect.forEach(
        [...new Set(cwds)],
        (c) => sessions.list(c).pipe(Effect.map((l) => l.map((i) => ({ ...i, at: c })))),
        { concurrency: 4 },
      )).flat()
      const out: ChatSummary[] = infos.map((i) => ({
        id: i.id,
        title: i.title,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        ...tag(i.at),
        status: statusFor(i.file, i.lastAssistantAt, seen.get(i.id)),
        ...(d.terminals?.has(i.id) ? { terminal: true as const } : {}),
        ...(icons.has(i.id) ? { icon: icons.get(i.id) } : {}),
        ...(active.has(i.id) ? { active: true as const } : {}),
      }))
      const have = new Set(out.map((c) => c.id))
      for (const [id, p] of pending) {
        if (have.has(id) || existsSync(p.file) || !cwds.some((c) => resolve(c) === p.cwd)) continue
        out.push({
          id,
          title: synthView(id, p).info!.title,
          createdAt: p.createdAt,
          updatedAt: p.createdAt,
          ...tag(p.cwd),
          status: statusFor(p.file),
          ...(d.terminals?.has(id) ? { terminal: true as const } : {}),
          ...(icons.has(id) ? { icon: icons.get(id) } : {}),
          ...(active.has(id) ? { active: true as const } : {}),
        })
      }
      // active chats: manual order (chat_active.at desc); the rest newest first
      return out.sort((a, b) =>
        a.active && b.active
          ? active.get(b.id)! - active.get(a.id)!
          : a.active
            ? -1
            : b.active
              ? 1
              : b.updatedAt - a.updatedAt,
      )
    })

  const get = (id: string) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      const view = yield* readView(id, loc)
      const cwd = view.info?.cwd ?? loc.cwd
      const proj = yield* projects.byCwd(cwd).pipe(Effect.orElseSucceed(() => undefined))
      const agent = proj ? undefined : (yield* agents.byCwd(cwd).pipe(Effect.orElseSucceed(() => undefined)))?.id
      const detail: ChatDetail = {
        id,
        title: view.info?.title ?? 'New chat',
        cwd,
        model: view.info?.model ?? null,
        context: { tokens: view.info?.contextTokens ?? 0, autoCompact: pi.autoCompact() },
        prompts: promptHistory(
          view.messages.length
            ? view.messages
                .filter((m) => m.role === 'user')
                .map((m) => m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n'))
            : [pending.get(id)?.text ?? ''],
        ), // pending chats: file not written yet
        ...(proj
          ? {
              project: {
                path: proj.project.path,
                name: proj.project.name,
                icon: proj.project.icon,
                git: proj.project.git,
              },
            }
          : {}),
        ...(agent ? { agent } : {}),
      }
      return detail
    })

  const entries = (id: string, beforeIn?: unknown, limit = 50): Effect.Effect<ChatEntriesPage, NotFound | BadRequest> =>
    Effect.gen(function* () {
      let before: number | undefined
      if (beforeIn !== undefined) {
        if (typeof beforeIn !== 'string' || !/^\d+$/.test(beforeIn))
          return yield* new BadRequest({ message: 'before must be an integer' })
        before = Number(beforeIn)
      }
      const loc = yield* locate(id)
      return pageOf((yield* readView(id, loc)).messages, before, limit)
    })

  // ---- run tracking: settled size + auto title -----------------------------------------------------

  /** Per file, once: after each settled run remember the size `exclusive` compares against. */
  const track = (loc: Loc) => {
    if (tracked.has(loc.file)) return
    tracked.add(loc.file)
    let ran = pi.live(loc.file).status === 'running'
    const off = pi.subscribe(loc.file, (e: PiEvent) => {
      if (e.type !== 'live') return
      // Process gone (idle close, crash, release): drop the subscription; the next send tracks again.
      if (!pi.has(loc.file)) {
        off()
        tracked.delete(loc.file)
      }
      if (e.live.status === 'running') {
        ran = true
        return
      }
      if (!ran) return
      ran = false
      Effect.runFork(remember(loc.file).pipe(Effect.ignore))
    })
  }

  /** Title + icon from the first prompt, once, forked from `create`. Failure or empty writes nothing. */
  const autoTitle = (loc: Loc, id: string, text: string, model: ChatModel | null) =>
    Effect.gen(function* () {
      const t = yield* piEffect(() => pi.autoTitle({ file: loc.file, cwd: loc.cwd, user: text, current: model }))
      if (t?.title) yield* remember(loc.file) // our own `session_info` line is not a foreign append
      if (t?.icon)
        yield* db.run(
          'INSERT INTO chat_icon (session_id, icon) VALUES (?, ?) ON CONFLICT(session_id) DO NOTHING',
          id,
          t.icon,
        )
    }).pipe(Effect.ignore)

  // ---- mutations ----------------------------------------------------------------------------------------

  /** Where a chat may live: an agent's folder (also the Chats folder when it is one), a project folder or a live worktree of one. */
  type Kind = 'agent' | 'project' | undefined
  const cwdKind = (cwd: string): Effect.Effect<Kind> =>
    projects.byCwd(cwd).pipe(
      Effect.flatMap((h): Effect.Effect<Kind, unknown> =>
        h
          ? Effect.succeed(h.branch && !existsSync(cwd) ? undefined : 'project')
          : agents.byCwd(cwd).pipe(Effect.map((a) => (a ? 'agent' : undefined))),
      ),
      Effect.orElseSucceed(() => undefined),
    )

  /**
   * What a process spawned in `cwd` would load: the folder AGENTS.md text ('' when missing, read-only) plus the agent config stamp
   * for an agent folder; for a project only the global stamp (its AGENTS.md is the owner's, never tracked).
   */
  const syncFolder = (cwd: string) =>
    projects.byCwd(cwd).pipe(
      Effect.flatMap((h): Effect.Effect<string | undefined, unknown> =>
        h
          ? Effect.succeed(agents.stamp())
          : agents
              .byCwd(cwd)
              .pipe(Effect.map((a) => (a ? `${agents.stamp()}\0${readAgentsFile(a.folder)}` : undefined))),
      ),
      Effect.orElseSucceed(() => undefined),
    )

  const create = (body: unknown) =>
    Effect.gen(function* () {
      const b = (body ?? {}) as Record<string, unknown>
      const text = yield* need(() => str(b.text, 'text'))
      const model = yield* parseModel(b.model)
      if (b.cwd !== undefined && (typeof b.cwd !== 'string' || !b.cwd.startsWith('/')))
        return yield* new BadRequest({ message: 'cwd must be an absolute path' })
      const cwd = typeof b.cwd === 'string' ? resolve(b.cwd) : chatsCwd
      const made = yield* createIn({ text, cwd, ...(model ? { model } : {}) })
      // Last step, nothing can fail after it: the new chat takes the folder's shell.
      return b.terminal === true && made.id && d.terminals?.move(cwd, made.id)
        ? { ...made, terminal: true as const }
        : made
    })

  /** `text` goes to pi; `title` (default `text`) is the raw prompt behind the chat's title and pending view. */
  const createIn = (a: { text: string; title?: string; cwd: string; model?: ChatModel }) =>
    Effect.gen(function* () {
      const { text, cwd, model } = a
      const raw = a.title ?? text
      const kind = yield* cwdKind(cwd)
      if (!kind)
        return yield* new BadRequest({ message: 'cwd must be an agent folder, a project folder or a project worktree' })
      const agentsText = yield* syncFolder(cwd)
      // Only set the model when the picker differs from pi's defaults.
      const def = pi.defaults()
      const differs =
        !!model &&
        (!def ||
          def.provider !== model.provider ||
          def.modelId !== model.modelId ||
          (model.thinkingLevel !== undefined && model.thinkingLevel !== def.thinkingLevel))
      const r = yield* piEffect(() => pi.start({ cwd, text, ...(differs ? { model } : {}) }))
      const loc = { file: r.sessionFile, cwd }
      if (agentsText !== undefined) agentsSeen.set(r.sessionFile, agentsText)
      // Handled by an extension: no session file will appear, so there is no chat to open.
      if (r.disposition === 'handled') return { id: null, disposition: 'handled' as const }
      pending.set(r.sessionId, { ...loc, text: raw, model: model ?? def, createdAt: Date.now() })
      located.set(r.sessionId, loc)
      // Seen at creation, so the first reply shows as `done` until the chat is viewed.
      yield* db.run(UPSERT_SEEN, r.sessionId, Date.now())
      yield* db.run(UPSERT_ACTIVE, r.sessionId, Date.now())
      setHop(r.sessionId, 0)
      track(loc)
      Effect.runFork(autoTitle(loc, r.sessionId, raw, model ?? def))
      return { id: r.sessionId, disposition: r.disposition }
    })

  /**
   * Before anything that spawns or talks to pi: if someone else appended since our idle process last saw the
   * file, close it so the next spawn reloads.
   */
  const moving = new Set<string>()
  const retry = new Map<string, string>() // chatId → worktree path this chat's move created (idempotent retry)
  const notMoving = (id: string) =>
    moving.has(id) ? Effect.fail(new Conflict({ message: 'This chat is moving' })) : Effect.void

  const exclusive = (loc: Loc) =>
    Effect.gen(function* () {
      const text = yield* syncFolder(loc.cwd)
      if (pi.has(loc.file) && pi.live(loc.file).status !== 'running') {
        const known = lastSize.get(loc.file)
        if (
          (known !== undefined && known !== (yield* sizeOf(loc.file))) ||
          (text !== undefined && text !== agentsSeen.get(loc.file))
        )
          yield* Effect.promise(() => pi.release(loc.file))
      }
      if (!pi.has(loc.file)) {
        // the process we spawn loads the file and AGENTS.md as they are now
        yield* remember(loc.file)
        if (text !== undefined) agentsSeen.set(loc.file, text)
      }
    })

  /** Hop count of the last agent message each chat received; the owner's input resets it. */
  const hops = new Map<string, number>()
  const setHop = (id: string, n: number) => {
    hops.delete(id) // re-insert: Map order = recency
    hops.set(id, n)
    // shortcut: 1000 entries, oldest dropped (its thread restarts at hop 1); upgrade if threads outlive that
    if (hops.size > 1000) hops.delete(hops.keys().next().value!)
  }

  /** Where a chat lives, for the chat list and the sender prefix. */
  const placeOf: Effect.Effect<(s: ChatSummary) => string> = Effect.gen(function* () {
    const as = yield* agents.list().pipe(Effect.orElseSucceed(() => []))
    const ps = yield* projects.list().pipe(Effect.orElseSucceed(() => []))
    return (s: ChatSummary) => {
      if (s.project) {
        const base = ps.find((p) => p.path === s.project)?.name ?? basename(s.project)
        return s.branch ? `${base}@${s.branch === DETACHED ? 'detached' : s.branch}` : base
      }
      return as.find((a) => a.id === s.agent)?.name ?? ''
    }
  })

  /** The chat id behind a pi process (pending map first: its file may not be written yet). */
  const callerId = (c: Loc): Effect.Effect<string | undefined> => {
    for (const [id, p] of pending) if (p.file === c.file) return Effect.succeed(id)
    // A chat still being created has no pending entry or file yet: its id is the file name's `_<id>.jsonl`.
    return sessions.read(c.file).pipe(
      Effect.map((v) => v.info?.id),
      Effect.orElseSucceed(() => /_([^_/]+)\.jsonl$/.exec(c.file)?.[1]),
    )
  }

  /** Start of every agent message from chat `id` (also how a queued message is traced to its sender). */
  const fromPrefix = (id: string) => `[from ${chatToken(id)} `

  /** `text` behind the "from chat" line telling the receiver who wrote it. */
  const prefixFor = (caller: Loc, text: string) =>
    Effect.gen(function* () {
      const id = yield* callerId(caller)
      // shortcut: a full list() scan per delivery; resolve just the caller's summary if chats get numerous
      const s = id ? (yield* list()).find((c) => c.id === id) : undefined
      const place = s ? (yield* placeOf)(s) : 'an unknown place'
      const title = firstLine(stripFrom(s?.title ?? 'New chat'))
        .slice(0, 60)
        .replaceAll('"', "'")
      return `${fromPrefix(id ?? 'unknown')}"${title}" in ${place} (an agent, not the owner); reply with send_chat chat="${id ?? 'unknown'}"]\n\n${text}`
    })

  /** Chats an agent may message: newest first, without the caller and missing worktrees; with `cwd`, only that target's chats (a project includes its worktrees). */
  const listRefs = (caller: Loc, cwd?: string): Effect.Effect<ChatRef[]> =>
    Effect.gen(function* () {
      const self = yield* callerId(caller)
      const place = yield* placeOf
      // shortcut: 50 most recent chats (per target if given); add an offset param if agents need older ones
      return (yield* list())
        .filter((c) => c.id !== self && !c.missing && (!cwd || c.cwd === cwd || c.project === cwd))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 50)
        .map((c): ChatRef => ({
          id: c.id,
          title: c.title,
          place: place(c),
          status: c.status,
          active: !!c.active,
          updatedAt: c.updatedAt,
        }))
    }).pipe(Effect.orElseSucceed(() => [] as ChatRef[]))

  /** The target of a `send_chat`: known, not moving, folder present. */
  const sendTarget = (id: string) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      yield* notMoving(id)
      if (!existsSync(loc.cwd)) return yield* new BadRequest({ message: 'The target folder is missing' })
      return loc
    })

  /** Messages from chat `self` still queued in `loc` (it reads them after its current step or at run end). */
  const waitingFrom = (loc: Loc, self: string) => {
    const q = pi.queued(loc.file)
    return [...q.steering, ...q.followUp].filter((t) => t.startsWith(fromPrefix(self))).length
  }

  /** Delivery of an agent message: like a normal send (steer: a busy target reads it after its current tool step), without touching seen (a closed chat is re-activated, not marked seen). Returns the disposition. */
  const deliver = (id: string, loc: Loc, text: string, hop: number) =>
    Effect.gen(function* () {
      yield* exclusive(loc)
      yield* db.run(UPSERT_ACTIVE, id, Date.now()) // before the send: a slow or failing send still shows the chat
      const sent = yield* piEffect(() => pi.send(loc.file, loc.cwd, text)).pipe(
        Effect.mapError((e) =>
          e instanceof TrustRequired
            ? new BadRequest({ message: 'Target needs a trust decision; ask the owner to open it' })
            : e,
        ),
      )
      setHop(id, hop)
      track(loc)
      return sent.disposition
    })

  /** `piano:new_chat`: creates the chat at once (no owner card). Failures reply `{ error, targets }`; the hop-cap reply is `{ error }` only. */
  const newChatRequest = (caller: Loc, placeholder: string) =>
    Effect.gen(function* () {
      const targets = yield* listTargets(projects, agents).pipe(Effect.orElseSucceed(() => []))
      return yield* Effect.gen(function* () {
        const a = yield* Effect.try({
          try: () => JSON.parse(placeholder),
          catch: () => new BadRequest({ message: 'The request is not valid JSON' }),
        })
        const prompt = typeof a?.prompt === 'string' ? a.prompt : ''
        if (!prompt.trim()) return yield* new BadRequest({ message: 'The prompt is empty' })
        const t = typeof a?.target === 'string' ? resolveTarget(targets, a.target) : undefined
        if (!t) return yield* new BadRequest({ message: `Unknown target: ${String(a?.target ?? '')}` })
        const self = yield* callerId(caller)
        const h = ((self ? hops.get(self) : 0) ?? 0) + 1
        if (h > HOP_CAP) return { reply: { error: 'Hop cap reached; ask the owner' } }
        const made = yield* prefixFor(caller, prompt).pipe(
          Effect.flatMap((text) => createIn({ text, title: prompt, cwd: t.cwd })),
        )
        if (!made.id) return yield* new BadRequest({ message: 'The prompt was handled without starting a chat' })
        setHop(made.id, h)
        return { reply: { id: made.id } as unknown }
      }).pipe(
        Effect.catch((e) =>
          Effect.succeed({
            reply: {
              error:
                e instanceof TrustRequired
                  ? 'Target needs a trust decision; ask the owner to open it'
                  : ((e as { message?: string }).message ?? 'failed'),
              targets,
            } as unknown,
          }),
        ),
      )
    })

  /** `piano:chats`, `piano:send_chat` and `piano:new_chat`, from the process `caller`. Every failure is a reply `{ error }`. */
  const pianoRequest = (caller: Loc, title: string, placeholder: string) =>
    Effect.gen(function* () {
      if (title === 'piano:chats') {
        const name = placeholder.trim()
        if (!name) return { reply: (yield* listRefs(caller)) as unknown }
        const targets = yield* listTargets(projects, agents)
        const t = resolveTarget(targets, name)
        if (!t) return { reply: { error: `Unknown target: ${name}`, targets } }
        return { reply: yield* listRefs(caller, t.cwd) }
      }
      if (title === 'piano:new_chat') return yield* newChatRequest(caller, placeholder)
      const a = yield* Effect.try({
        try: () => JSON.parse(placeholder),
        catch: () => new BadRequest({ message: 'The request is not valid JSON' }),
      })
      const rawChat = yield* need(() => str(a?.chat, 'chat', 200))
      const chat = chatIdOf(rawChat) ?? rawChat
      const text = yield* need(() => str(a?.text, 'text'))
      const self = yield* callerId(caller)
      if (!self) return yield* new BadRequest({ message: 'The calling chat is unknown' })
      if (!SAFE_ID.test(chat)) return yield* new NotFound({ message: 'Chat not found' })
      if (chat === self) return yield* new BadRequest({ message: 'A chat cannot message itself' })
      const loc = yield* sendTarget(chat)
      // crossed: that chat's message to us is still queued as steering and reaches us right after this step (followUp would refuse until run end)
      if (pi.queued(caller.file).steering.some((t) => t.startsWith(fromPrefix(chat))))
        return {
          reply: {
            error: `Not sent: ${chatToken(chat)} already wrote to you and its message reaches you right after this step. Read it, then send again only if still needed.`,
          },
        }
      const h = (hops.get(self) ?? 0) + 1
      if (h > HOP_CAP) {
        // shortcut: full list() scan, only on the rare card
        const t = (yield* list()).find((c) => c.id === chat)
        const place = t ? (yield* placeOf)(t) : 'an unknown place'
        const tt = t?.title ?? chat
        return { confirm: { title: `Send to "${tt}" in ${place}`, sendChat: { chat, title: tt, place, text } } }
      }
      const d = yield* deliver(chat, loc, yield* prefixFor(caller, text), h)
      return { reply: { ok: true, status: d === 'queued' ? 'queued' : 'started', waiting: waitingFrom(loc, self) } }
    }).pipe(Effect.catch((e) => Effect.succeed({ reply: { error: (e as { message?: string }).message ?? 'failed' } })))

  pi.setPianoHandler((caller, title, placeholder) => Effect.runPromise(pianoRequest(caller, title, placeholder)))

  const send = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const b = (body ?? {}) as Record<string, unknown>
      const text = yield* need(() => str(b.text, 'text'))
      const requestId = yield* need(() => str(b.requestId, 'requestId', 200))
      const cached = answers.get(requestId)
      if (cached) return cached
      yield* notMoving(id)
      const loc = yield* locate(id)
      yield* exclusive(loc)
      const r = yield* piEffect(() => pi.send(loc.file, loc.cwd, text))
      yield* db.run(UPSERT_ACTIVE, id, Date.now())
      setHop(id, 0)
      track(loc)
      answers.set(requestId, r)
      if (answers.size > 200) answers.delete(answers.keys().next().value!)
      return r
    })

  const abort = (id: string) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      return yield* piEffect(() => pi.abort(loc.file)) // only our own process can be aborted
    })

  /** Takes queued messages back without aborting: all, or one `{ index, text }`. */
  const dequeue = (id: string, body?: unknown) =>
    Effect.gen(function* () {
      const pick = yield* need((): { index: number; text: string } | undefined => {
        if (body != null && (typeof body !== 'object' || Array.isArray(body)))
          throw new BadRequest({ message: 'body must be an object' })
        const b = (body ?? {}) as Record<string, unknown>
        if (b.index === undefined && b.text === undefined) return undefined
        if (typeof b.index !== 'number' || !Number.isInteger(b.index) || b.index < 0)
          throw new BadRequest({ message: 'index must be a non-negative integer' })
        return { index: b.index, text: str(b.text, 'text') }
      })
      yield* notMoving(id)
      const loc = yield* locate(id)
      return yield* piEffect(() => pi.dequeue(loc.file, pick))
    })

  const patch = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const m = yield* parseModel(body)
      if (!m) return yield* new BadRequest({ message: 'provider and modelId are required' })
      yield* notMoving(id)
      const loc = yield* locate(id)
      const known = (yield* piEffect(() => pi.models())).find(
        (x) => x.provider === m.provider && x.modelId === m.modelId,
      )
      if (!known) return yield* new BadRequest({ message: 'Unknown model' })
      if (m.thinkingLevel !== undefined && !known.thinkingLevels.includes(m.thinkingLevel))
        return yield* new BadRequest({ message: 'Unsupported thinking level' })
      yield* exclusive(loc)
      yield* piEffect(() => pi.setModel(loc.file, loc.cwd, m))
      yield* remember(loc.file) // model_change lines are ours
      track(loc)
      return m
    })

  /** Body `{ name?, icon? }` (icon `null` clears it). Returns `{ ok: true }`. */
  const edit = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const b = (body ?? {}) as Record<string, unknown>
      const hasName = b.name !== undefined
      const hasIcon = b.icon !== undefined
      if (!hasName && !hasIcon) return yield* new BadRequest({ message: 'name or icon is required' })
      const name = hasName ? (typeof b.name === 'string' ? b.name.trim() : '') : undefined
      if (hasName && (!name || name.length > 200))
        return yield* new BadRequest({ message: 'name must be 1-200 characters' })
      if (hasIcon && b.icon !== null && !isLucide(b.icon)) return yield* new BadRequest({ message: 'Unknown icon' })
      yield* notMoving(id)
      const loc = yield* locate(id)
      if (name) {
        const view = yield* readView(id, loc)
        if (view.info?.name !== name) {
          yield* exclusive(loc)
          yield* piEffect(() => pi.setName(loc.file, loc.cwd, name))
          yield* remember(loc.file) // our own session_info line
          track(loc)
        }
      }
      if (b.icon === null) yield* db.run('DELETE FROM chat_icon WHERE session_id = ?', id)
      else if (typeof b.icon === 'string') {
        yield* db.run(
          'INSERT INTO chat_icon (session_id, icon) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET icon = excluded.icon',
          id,
          b.icon,
        )
      }
      return { ok: true as const }
    })

  /** A title + icon proposal from the first exchange. Writes nothing and spawns no RPC process. */
  const suggest = (id: string) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      const view = yield* readView(id, loc)
      const textOf = (role: 'user' | 'assistant') =>
        view.messages
          .filter((m) => m.role === role)
          .map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'))
          .find(Boolean) ?? ''
      const user = textOf('user')
      if (!user.trim()) return yield* new BadRequest({ message: 'This chat has no message yet' })
      return yield* piEffect(() => pi.suggestTitle({ user, current: view.info?.model }))
    })

  /** Takes a chat out of the sidebar's active list. */
  const close = (id: string) =>
    Effect.gen(function* () {
      yield* locate(id)
      yield* db.run('DELETE FROM chat_active WHERE session_id = ?', id)
      d.terminals?.kill(id)
      return { ok: true as const }
    })

  /** Puts a chat on the sidebar's active list (no change when already there). */
  const activate = (id: string) =>
    Effect.gen(function* () {
      yield* locate(id)
      yield* notMoving(id)
      yield* db.run(UPSERT_ACTIVE, id, Date.now())
      return { ok: true as const }
    })

  /** Manual order of active chats: the given ids take their current `at` slots (desc) in the new order. */
  const reorder = (ids: unknown) =>
    Effect.gen(function* () {
      if (!Array.isArray(ids) || ids.length > 500 || ids.some((i) => typeof i !== 'string'))
        return yield* new BadRequest({ message: 'ids must be an array of strings (max 500)' })
      const have = yield* db.all<{ session_id: string; at: number }>('SELECT session_id, at FROM chat_active')
      const at = new Map(have.map((r) => [r.session_id, r.at]))
      const mine = [...new Set(ids as string[])].filter((i) => at.has(i))
      const slots = mine.map((i) => at.get(i)!).sort((a, b) => b - a)
      // ties get distinct values so the order sticks
      for (let i = 1; i < slots.length; i++) if (slots[i]! >= slots[i - 1]!) slots[i] = slots[i - 1]! - 1
      for (const [i, id] of mine.entries())
        yield* db.run('UPDATE chat_active SET at = ? WHERE session_id = ?', slots[i]!, id)
      return { ok: true as const }
    })

  const seen = (id: string) =>
    Effect.gen(function* () {
      yield* locate(id)
      yield* db.run(UPSERT_SEEN, id, Date.now())
      return { ok: true as const }
    })

  /** `send_chat` accepts in flight (a double click must not deliver twice). */
  const accepting = new Set<string>()

  /** Accept of a `send_chat` card: counts as owner input (hop 0). pi gets `{ ok }` or `{ error }`. */
  const acceptSendChat = (loc: Loc, requestId: string, sc: NonNullable<ChatDialog['sendChat']>) =>
    Effect.gen(function* () {
      if (accepting.has(requestId)) return yield* new Conflict({ message: 'Already sending this message' })
      accepting.add(requestId)
      const reply = yield* Effect.gen(function* () {
        const target = yield* sendTarget(sc.chat)
        const d = yield* deliver(sc.chat, target, yield* prefixFor(loc, sc.text), 0)
        const self = yield* callerId(loc)
        if (self) setHop(self, 0) // the owner's Accept is input for the sender too
        return {
          ok: true,
          status: d === 'queued' ? 'queued' : 'started',
          waiting: self ? waitingFrom(target, self) : 0,
        }
      }).pipe(
        Effect.tapError((e) =>
          piEffect(() => pi.answerDialog(loc.file, { requestId, value: JSON.stringify({ error: e.message }) })).pipe(
            Effect.ignore,
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            accepting.delete(requestId)
          }),
        ),
      )
      yield* piEffect(() => pi.answerDialog(loc.file, { requestId, value: JSON.stringify(reply) })).pipe(Effect.ignore) // the sender may have aborted meanwhile
      return { ok: true as const }
    })

  const noDialog = (e: PiError) =>
    Effect.fail(e.message === 'No such dialog' ? new Conflict({ message: 'That dialog is no longer pending' }) : e)

  const answerUi = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const b = (body ?? {}) as Record<string, unknown>
      const requestId = yield* need(() => str(b.requestId, 'requestId', 200))
      if (b.value !== undefined && typeof b.value !== 'string')
        return yield* new BadRequest({ message: 'value must be a string' })
      if (b.confirmed !== undefined && typeof b.confirmed !== 'boolean')
        return yield* new BadRequest({ message: 'confirmed must be a boolean' })
      yield* notMoving(id)
      const loc = yield* locate(id)
      const dialog = pi.live(loc.file).dialogs.find((x) => x.requestId === requestId)
      const accept = b.confirmed === true && b.cancelled !== true
      if (dialog?.sendChat && accept) return yield* acceptSendChat(loc, requestId, dialog.sendChat)
      if (dialog?.sendChat) {
        // decline: pi gets `cancelled`, never a bare `confirmed:false`
        yield* piEffect(() => pi.answerDialog(loc.file, { requestId, cancelled: true })).pipe(
          Effect.catchTag('PiError', noDialog),
        )
        return { ok: true as const }
      }
      yield* piEffect(() =>
        pi.answerDialog(loc.file, {
          requestId,
          value: b.value as string | undefined,
          confirmed: b.confirmed as boolean | undefined,
          cancelled: b.cancelled === true,
        }),
      ).pipe(Effect.catchTag('PiError', noDialog))
      return { ok: true as const }
    })

  /** Trash (pi's own way of deleting from /resume), only inside the session's own dir; an idle process is released first. */
  const remove = (id: string, opts?: { external?: boolean }) =>
    Effect.gen(function* () {
      if (opts?.external) yield* notMoving(id)
      const loc = yield* locate(id)
      if (pi.has(loc.file)) {
        const live = pi.live(loc.file)
        if (live.status === 'running' || live.dialogs.length)
          return yield* new Conflict({ message: 'This chat is in use' })
        yield* Effect.promise(() => pi.release(loc.file))
      }
      if (!loc.file.endsWith('.jsonl') || dirname(loc.file) !== sessions.dirFor(loc.cwd) || !existsSync(loc.file)) {
        return yield* new NotFound({ message: 'Chat not found' })
      }
      yield* Effect.tryPromise({
        try: () =>
          new Promise<void>((ok, fail) =>
            execFile(trashBin, [loc.file], { timeout: 10_000 }, (e) => (e ? fail(e) : ok())),
          ),
        catch: () => new Conflict({ message: 'Could not move the chat to the trash' }),
      })
      d.terminals?.kill(id)
      located.delete(id)
      pending.delete(id)
      lastSize.delete(loc.file)
      agentsSeen.delete(loc.file)
      yield* db.run('DELETE FROM session_seen WHERE session_id = ?', id).pipe(Effect.ignore)
      yield* db.run('DELETE FROM chat_icon WHERE session_id = ?', id).pipe(Effect.ignore)
      yield* db.run('DELETE FROM chat_active WHERE session_id = ?', id).pipe(Effect.ignore)
      return { ok: true as const }
    })

  /**
   * Fork chat `id` into `target(loc)`'s cwd (`pi --fork`), copy piano's per-chat state to the new id, trash the old chat.
   * `prepare` runs once the chat is locked and released; it returns the target cwd.
   */
  const forkMove = (
    id: string,
    loc: Loc,
    prepare: () => Effect.Effect<string, unknown, never>,
    failNote?: (cwd: string) => string,
  ) =>
    Effect.gen(function* () {
      if (moving.has(id)) return yield* new Conflict({ message: 'A move is already running' })
      moving.add(id)
      return yield* Effect.gen(function* () {
        if (pi.has(loc.file)) {
          const live = pi.live(loc.file)
          if (live.status === 'running' || live.dialogs.length)
            return yield* new Conflict({ message: 'This chat is in use' })
          yield* Effect.promise(() => pi.release(loc.file))
        }
        const cwd = yield* prepare()
        const r = yield* piEffect(() => pi.fork({ cwd, source: loc.file })).pipe(
          Effect.catchTag('PiError', (e) =>
            Effect.fail(new PiError({ message: failNote ? `${e.message} ${failNote(cwd)}` : e.message })),
          ),
        )
        for (const sql of [
          'INSERT INTO chat_icon (session_id, icon) SELECT ?, icon FROM chat_icon WHERE session_id = ? ON CONFLICT(session_id) DO UPDATE SET icon = excluded.icon',
          'INSERT INTO chat_active (session_id, at) SELECT ?, at FROM chat_active WHERE session_id = ? ON CONFLICT(session_id) DO UPDATE SET at = excluded.at',
        ])
          yield* db.run(sql, r.sessionId, id)
        yield* db.run(UPSERT_SEEN, r.sessionId, Date.now())
        located.set(r.sessionId, { file: r.sessionFile, cwd })
        yield* remove(id).pipe(Effect.ignore) // the fork exists; a failed trash must not fail the move
        return { id: r.sessionId }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            moving.delete(id)
          }),
        ),
      )
    })

  /** Fork a git project chat into a new worktree on `body.branch`; the old chat is trashed. */
  const moveToWorktree = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      const h = yield* projects.byCwd(loc.cwd).pipe(Effect.orElseSucceed(() => undefined))
      if (!h || h.branch || !h.project.git || h.project.path !== resolve(loc.cwd))
        return yield* new BadRequest({ message: 'Only git project chats can move to a worktree' })
      const repo = h.project.path
      const branch = yield* need(() => str((body as Record<string, unknown> | null)?.branch, 'branch', 200).trim())
      // before checkBranch: existsSync(path) runs first below, and '..' would resolve outside worktrees/
      if (/^\.+$/.test(branch)) return yield* new BadRequest({ message: 'Invalid branch name' })
      return yield* forkMove(
        id,
        loc,
        () =>
          Effect.gen(function* () {
            const path = join(canon(d.dataDir), 'worktrees', basename(repo), branch.replaceAll('/', '-'))
            if (existsSync(path)) {
              // Reuse only for an idempotent retry of this chat's own move (e.g. after trust was granted).
              if (!(yield* withGit(isWorktreeOf(repo, path, branch))))
                return yield* new Conflict({ message: `Folder ${path} already exists` })
              // After a restart the retry map is empty: a recorded worktree with no sessions yet is also ours to reuse.
              const recorded =
                (yield* db
                  .all<{ path: string }>('SELECT path FROM repo_worktree WHERE repo = ? AND path = ?', repo, path)
                  .pipe(Effect.orElseSucceed(() => []))).length > 0
              const unused =
                recorded && (yield* sessions.list(path).pipe(Effect.orElseSucceed(() => [{}]))).length === 0
              if (retry.get(id) !== path && !unused)
                return yield* new BadRequest({ message: `Branch ${branch} already exists` })
            } else {
              yield* withGit(checkBranch(repo, branch))
              yield* withGit(addWorktree(repo, path, branch))
              retry.set(id, path)
            }
            yield* projects.rememberWorktree(repo, path, branch)
            return path
          }),
        (path) => `(the worktree was left at ${path})`,
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            retry.delete(id)
          }),
        ),
      )
    })

  /** Fork a chat into another allowed cwd (agent folder or project folder); the old chat is trashed. Body `{ cwd }`. */
  const moveTo = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const c = (body as Record<string, unknown> | null)?.cwd
      if (typeof c !== 'string' || !c.startsWith('/'))
        return yield* new BadRequest({ message: 'cwd must be an absolute path' })
      const cwd = resolve(c)
      const kind = yield* cwdKind(cwd)
      const wt = yield* projects.byCwd(cwd).pipe(
        Effect.map((h) => !!h?.branch),
        Effect.orElseSucceed(() => false),
      )
      if (!kind || wt) return yield* new BadRequest({ message: 'cwd must be an agent folder or a project folder' })
      const loc = yield* locate(id)
      if (resolve(loc.cwd) === cwd) return yield* new BadRequest({ message: 'The chat is already there' })
      return yield* forkMove(id, loc, () => Effect.succeed(cwd))
    })

  /** Merged check, worktree removal, branch deletion (not for a detached HEAD); returns git's reason when the branch stayed. */
  const closeWt = (repo: string, path: string, branch: string, discard: boolean) =>
    Effect.gen(function* () {
      const { main, list } = yield* withGit(listWorktrees(repo))
      // The caller's branch may come from a stale cache.
      const live = list.find((w) => w.path === canon(path))
      if (live && live.branch !== branch) return yield* new BadRequest({ message: 'The worktree changed; try again' })
      if (!discard && !(yield* withGit(isMerged(path, branch, main))))
        return yield* new BadRequest({ message: `Branch ${branch} is not merged` })
      yield* withGit(removeWorktree(repo, path, discard))
      if (branch === DETACHED) return undefined
      const del = yield* withGit(deleteBranch(repo, branch, discard))
      return del.ok ? undefined : del.err || `git branch ${discard ? '-D' : '-d'} ${branch} failed`
    })

  /** Close a worktree by path (no chat needed): known worktree, no chats in it. */
  const closeWorktreeAt = (cwd: unknown, discard: boolean) =>
    Effect.gen(function* () {
      const k = yield* knownRepo(cwd).pipe(Effect.provideService(Projects, projects))
      if (!k.branch) return yield* new BadRequest({ message: 'Only worktrees can be closed' })
      if ((yield* sessions.list(k.cwd)).length)
        return yield* new Conflict({ message: 'Close it from one of its chats' })
      const branchKept = yield* closeWt(k.project, k.cwd, k.branch, discard)
      return branchKept ? { branchKept } : {}
    })

  /** Switch the branch of a project's main checkout: refused while one of its chats runs or waits for input. */
  const switchBranch = (cwd: unknown, branch: unknown) =>
    Effect.gen(function* () {
      const k = yield* knownRepo(cwd).pipe(Effect.provideService(Projects, projects))
      if (k.cwd !== k.project) return yield* new BadRequest({ message: 'Only the main checkout can switch branches' })
      const busy = (yield* list(k.project)).some(
        (c) => c.cwd === k.cwd && (c.status === 'running' || c.status === 'blocked'),
      )
      if (busy) return yield* new Conflict({ message: 'A chat in this folder is in use' })
      // also after an error: a failed post-checkout hook exits 1 with the branch already changed
      yield* withGit(gitSwitch(k.cwd, branch)).pipe(Effect.ensuring(projects.forget(k.project)))
      return { ok: true as const }
    })

  /** Close a worktree chat: remove the (merged, clean) worktree, delete its branch, fork the chat into the repo. `discard` skips the merged check and forces both removals. */
  const closeWorktree = (id: string, discard = false, trashAll = false) =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      const h = yield* projects.byCwd(loc.cwd).pipe(Effect.orElseSucceed(() => undefined))
      if (!h?.branch) return yield* new BadRequest({ message: 'Only worktree chats can be closed' })
      const { branch } = h
      const repo = h.project.path
      const path = loc.cwd
      let branchKept: string | undefined
      const removeWt = closeWt(repo, path, branch, discard).pipe(
        Effect.tap((k) =>
          Effect.sync(() => {
            branchKept = k
          }),
        ),
      )
      if (trashAll) {
        if (!existsSync(path)) return yield* new BadRequest({ message: 'The worktree folder is gone' })
        const all = yield* sessions.list(path)
        const ids = all.map((s) => s.id)
        if (ids.some((i) => moving.has(i))) return yield* new Conflict({ message: 'This chat is moving' })
        for (const i of ids) moving.add(i)
        return yield* Effect.gen(function* () {
          const busy = all.filter(
            (s) => pi.has(s.file) && (pi.live(s.file).status === 'running' || pi.live(s.file).dialogs.length),
          )
          if (busy.length) return yield* new Conflict({ message: 'A chat in this worktree is in use' })
          for (const s of all) if (pi.has(s.file)) yield* Effect.promise(() => pi.release(s.file))
          yield* removeWt
          for (const i of ids) yield* remove(i).pipe(Effect.ignore)
          return branchKept ? { trashed: ids, branchKept } : { trashed: ids }
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              for (const i of ids) moving.delete(i)
            }),
          ),
        )
      }
      const r = yield* forkMove(
        id,
        loc,
        () =>
          Effect.gen(function* () {
            if (!existsSync(path)) return repo
            for (const s of yield* sessions.list(path).pipe(Effect.orElseSucceed(() => []))) {
              if (s.file !== loc.file)
                return yield* new Conflict({ message: 'Move or delete the other chats in this worktree first' })
            }
            yield* removeWt
            return repo
          }),
        () => '(the worktree is gone; use Move back to repo to retry)',
      )
      return branchKept ? { ...r, branchKept } : r
    })

  const models = () =>
    piEffect(() => pi.models()).pipe(Effect.map((m): ModelsResponse => ({ models: m, defaults: pi.defaults() })))

  // ---- SSE -----------------------------------------------------------------------------------------------

  /**
   * Frames for one chat. First frame: the last page, or with `since` every message with `seq >= since`
   * (`reset` when the cursor is beyond the file). Later frames only when something changed. Finalizers
   * (fs.watch, poll timer, pi subscription) run when the stream ends or is interrupted.
   */
  const watch = (id: string, since?: number): Effect.Effect<Stream.Stream<ChatUpdate>, NotFound> =>
    Effect.gen(function* () {
      const loc = yield* locate(id)
      return Stream.callback<ChatUpdate>((queue) =>
        Effect.gen(function* () {
          let prev: SessionView | undefined
          let lastKey = ''
          let notes: NonNullable<ChatUpdate['notify']> = []
          let busy = false
          let again = false
          let closed = false

          const frame = Effect.gen(function* () {
            const { view, changed, reset } = yield* followView(id, loc, prev)
            const live = pi.live(loc.file)
            const q = pi.queued(loc.file)
            const rest = {
              live,
              status: statusFor(loc.file, view.info?.lastAssistantAt, (yield* seenMap).get(id)),
              queued: pi.has(loc.file) ? [...q.steering, ...q.followUp] : [],
              ...(pi.has(loc.file) ? { alive: true as const } : {}),
            }
            const key = JSON.stringify(rest)
            const first = prev === undefined
            let messages = changed
            let isReset = reset
            if (first) {
              const last = view.messages.at(-1)?.seq ?? 0
              if (since === undefined) messages = pageOf(view.messages).messages
              else if (since > last) {
                isReset = true
                messages = pageOf(view.messages).messages
              } else messages = view.messages.filter((m) => m.seq >= since) // `>=`: the cursor message may have gained a tool result
            } else if (reset) messages = pageOf(view.messages).messages
            prev = view
            const notify = notes
            notes = []
            if (!first && !messages.length && !isReset && !notify.length && key === lastKey) return
            lastKey = key
            Queue.offerUnsafe(queue, {
              messages,
              cursor: view.messages.at(-1)?.seq ?? 0,
              ...(isReset ? { reset: true as const } : {}),
              ...rest,
              ...(notify.length ? { notify } : {}),
            })
          })

          const tick = async () => {
            if (busy) {
              again = true
              return
            }
            busy = true
            try {
              do {
                again = false
                await Effect.runPromise(frame.pipe(Effect.ignore))
              } while (again && !closed)
            } finally {
              busy = false
            }
          }

          yield* Effect.acquireRelease(
            Effect.sync(() => {
              try {
                return fsWatch(loc.file, () => void tick())
              } catch {
                return undefined
              }
            }),
            (w) => Effect.sync(() => w?.close()),
          )
          // The poll covers a file that does not exist yet and fs.watch gaps.
          yield* Effect.acquireRelease(
            Effect.sync(() => setInterval(() => void tick(), 1000)),
            (t) =>
              Effect.sync(() => {
                closed = true
                clearInterval(t)
              }),
          )
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              pi.subscribe(loc.file, (e) => {
                if (e.type === 'notify') notes.push({ message: e.message, notifyType: e.level })
                void tick()
              }),
            ),
            (off) => Effect.sync(off),
          )
          yield* Effect.acquireRelease(
            Effect.sync(() => pi.hold(loc.file)),
            (release) => Effect.sync(release),
          )
          yield* Effect.promise(tick) // first frame right away
        }),
      )
    })

  /** Where a terminal starts: the folder of chat `id`, or `id` itself when it is a folder `create` accepts. */
  const cwdOf = (id: string): Effect.Effect<string, NotFound> => {
    if (!id.startsWith('/')) return locate(id).pipe(Effect.map((l) => l.cwd))
    const cwd = resolve(id)
    return cwdKind(cwd).pipe(
      Effect.flatMap((k) => (k ? Effect.succeed(cwd) : Effect.fail(new NotFound({ message: 'Folder not found' })))),
    )
  }

  return {
    cwdOf,
    list,
    get,
    entries,
    create,
    send,
    abort,
    dequeue,
    patch,
    seen,
    answerUi,
    remove,
    moveToWorktree,
    closeWorktree,
    closeWorktreeAt,
    switchBranch,
    moveTo,
    edit,
    suggest,
    close,
    activate,
    reorder,
    models,
    watch,
  }
}

export class Chats extends Context.Service<Chats, ReturnType<typeof makeChats>>()('piano/services/Chats') {
  static readonly layer = Layer.effect(
    Chats,
    Effect.gen(function* () {
      const { chatsCwd, dataDir } = yield* AppConfig
      return Chats.of(
        makeChats({
          db: yield* Db,
          sessions: yield* Sessions,
          pi: yield* Pi,
          projects: yield* Projects,
          agents: yield* Agents,
          terminals: yield* Terminals,
          chatsCwd,
          dataDir,
        }),
      )
    }),
  )
}
