import { Context, Effect, Layer, Queue, Schema, Stream } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync, watch as fsWatch } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import type {
  ChatDetail, ChatEntriesPage, ChatLive, ChatModel, ChatStatus, ChatSummary, ChatUpdate, ModelsResponse,
} from '../../shared/types/chat'
import { pageOf, type SessionView } from '../utils/sessionFile'
import { AppConfig } from './Config'
import { Db } from './Db'
import { BadRequest, NotFound } from './Errors'
import { Herdr, type AgentInfo, type AgentMap, type AgentSnapshot } from './Herdr'
import { Pi, piEffect, type PiApi, type PiEvent } from './Pi'
import { Projects } from './Projects'
import { Sessions } from './Sessions'

/** The request is valid but the session is held by someone else (terminal pi, a running piano process). */
export class Conflict extends Schema.TaggedError<Conflict>()('Conflict', { message: Schema.String }) {}

type Owner = 'piano' | 'terminal' | null
interface Loc { file: string; cwd: string }
/** A chat piano just created whose file pi has not written yet. */
interface Pending extends Loc { text: string; model: ChatModel | null; createdAt: number }

const PENDING_TTL_MS = 3 * 60_000
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** `blocked` = dialog or herdr blocked; `running` = piano streaming or herdr working; `done` = reply newer than seen. */
export const computeStatus = (a: { running: boolean; blocked: boolean; lastAssistantAt?: number; seenAt?: number }): ChatStatus =>
  a.blocked ? 'blocked'
    : a.running ? 'running'
    : a.lastAssistantAt !== undefined && a.seenAt !== undefined && a.lastAssistantAt > a.seenAt ? 'done'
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
    const provider = str(m.provider, 'provider', 200); const modelId = str(m.modelId, 'modelId', 200)
    return m.thinkingLevel === undefined || m.thinkingLevel === null
      ? { provider, modelId }
      : { provider, modelId, thinkingLevel: str(m.thinkingLevel, 'thinkingLevel', 50) }
  })

export interface MakeChatsDeps {
  db: Context.Service.Shape<typeof Db>
  sessions: Context.Service.Shape<typeof Sessions>
  pi: PiApi
  herdr: Context.Service.Shape<typeof Herdr>
  projects: Context.Service.Shape<typeof Projects>
  chatsCwd: string
  /** Defaults to macOS `/usr/bin/trash` (what pi's /resume uses). */
  trashBin?: string
}

const UPSERT_SEEN = 'INSERT INTO session_seen (session_id, seen_at) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET seen_at = excluded.seen_at'

export const makeChats = (d: MakeChatsDeps) => {
  const { db, sessions, pi, herdr, projects } = d
  const chatsCwd = resolve(d.chatsCwd)
  const trashBin = d.trashBin ?? '/usr/bin/trash'

  const pending = new Map<string, Pending>()
  const located = new Map<string, Loc>()
  /** File size our process last left behind; a different size when idle = another writer appended. */
  const lastSize = new Map<string, number>()
  const tracked = new Set<string>()
  const titled = new Set<string>()
  /** requestId → response: a retried POST must not prompt twice. */
  const answers = new Map<string, { disposition: string }>()
  let chatsWorkspace: string | undefined

  const sizeOf = (file: string) => Effect.promise(() => stat(file).then((s) => s.size, () => 0))
  const remember = (file: string) => sizeOf(file).pipe(Effect.tap((n) => Effect.sync(() => lastSize.set(file, n))))

  // ---- lookup -------------------------------------------------------------------------------

  /** Chats cwd + every project repo and worktree. */
  const knownCwds = Effect.gen(function*() {
    const out = [chatsCwd]
    for (const p of yield* projects.list()) {
      const full = yield* projects.get(p.id)
      for (const r of full.repos) out.push(r.path, ...r.worktrees.map((w) => w.path))
    }
    return [...new Set(out)]
  }).pipe(Effect.orElseSucceed(() => [chatsCwd]))

  /** A pending chat whose file never appeared (prompt failed or was handled elsewhere) must not linger. */
  const expirePending = () => {
    for (const [id, p] of pending) if (Date.now() - p.createdAt > PENDING_TTL_MS && !existsSync(p.file)) { pending.delete(id); located.delete(id) }
  }

  const locate = (id: string): Effect.Effect<Loc, NotFound> =>
    Effect.gen(function*() {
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
      for (const cwd of yield* knownCwds) {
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
      id, cwd: p.cwd, title: p.text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'New chat', model: p.model,
      createdAt: p.createdAt, updatedAt: p.createdAt,
    },
  })

  const readView = (id: string, loc: Loc): Effect.Effect<SessionView, NotFound> =>
    sessions.read(loc.file).pipe(Effect.catch((e) => {
      const p = pending.get(id)
      return p ? Effect.succeed(synthView(id, p)) : Effect.fail(e)
    }))

  const followView = (id: string, loc: Loc, prev?: SessionView) =>
    sessions.follow(loc.file, prev).pipe(Effect.catch((e) => {
      const p = pending.get(id)
      return p ? Effect.succeed({ view: synthView(id, p), changed: [] as SessionView['messages'], reset: false }) : Effect.fail(e)
    }))

  // ---- ownership & status ----------------------------------------------------------------------

  /** `undefined` = herdr unreachable (ownership unknowable). */
  const agentMap = herdr.agentsBySessionFile().pipe(
    Effect.map((m): AgentMap | undefined => m),
    Effect.orElseSucceed((): AgentMap | undefined => undefined),
  )

  const ownerOf = (file: string, agents: AgentMap | undefined): Owner =>
    agents?.has(file) ? 'terminal' : pi.has(file) ? 'piano' : null

  const liveOf = (file: string, agent: AgentInfo | undefined): ChatLive =>
    agent ? { text: '', tools: [], status: agent.status === 'working' ? 'running' : 'idle' } : pi.live(file)

  const seenMap = db.all<{ session_id: string; seen_at: number }>('SELECT session_id, seen_at FROM session_seen').pipe(
    Effect.map((rows) => new Map(rows.map((r) => [r.session_id, r.seen_at]))),
    Effect.orElseSucceed(() => new Map<string, number>()),
  )

  const statusFor = (file: string, agent: AgentInfo | undefined, lastAssistantAt?: number, seenAt?: number): ChatStatus => {
    const live = pi.live(file)
    return computeStatus({
      running: agent ? agent.status === 'working' : live.status === 'running',
      blocked: agent ? agent.status === 'blocked' : !!live.dialog,
      lastAssistantAt, seenAt,
    })
  }

  // ---- list / get / entries ---------------------------------------------------------------------

  const list = (projectId?: string) =>
    Effect.gen(function*() {
      const cwds = projectId
        ? yield* projects.get(projectId).pipe(Effect.map((p) => p.repos.flatMap((r) => [r.path, ...r.worktrees.map((w) => w.path)])))
        : [chatsCwd]
      expirePending()
      const [agents, seen] = yield* Effect.all([agentMap, seenMap], { concurrency: 2 })
      const infos = (yield* Effect.forEach([...new Set(cwds)], (c) => sessions.list(c), { concurrency: 4 })).flat()
      const out: ChatSummary[] = infos.map((i) => ({
        id: i.id, title: i.title, createdAt: i.createdAt, updatedAt: i.updatedAt,
        status: statusFor(i.file, agents?.get(i.file), i.lastAssistantAt, seen.get(i.id)),
      }))
      const have = new Set(out.map((c) => c.id))
      for (const [id, p] of pending) {
        if (have.has(id) || existsSync(p.file) || !cwds.some((c) => resolve(c) === p.cwd)) continue
        out.push({ id, title: synthView(id, p).info!.title, createdAt: p.createdAt, updatedAt: p.createdAt, status: statusFor(p.file, undefined) })
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt)
    })

  const get = (id: string) =>
    Effect.gen(function*() {
      const loc = yield* locate(id)
      const view = yield* readView(id, loc)
      const agents = yield* agentMap
      const agent = agents?.get(loc.file)
      const cwd = view.info?.cwd ?? loc.cwd
      const proj = cwd === chatsCwd ? undefined : yield* projects.byCwd(cwd).pipe(Effect.orElseSucceed(() => undefined))
      const detail: ChatDetail = {
        id, title: view.info?.title ?? 'New chat', cwd, model: view.info?.model ?? null,
        owner: ownerOf(loc.file, agents),
        ...(agent ? { terminal: { workspaceId: agent.workspaceId, paneId: agent.paneId } } : {}),
        ...(proj ? { project: { id: proj.project.id, name: proj.project.name } } : {}),
      }
      return detail
    })

  const entries = (id: string, beforeIn?: unknown, limit = 50): Effect.Effect<ChatEntriesPage, NotFound | BadRequest> =>
    Effect.gen(function*() {
      let before: number | undefined
      if (beforeIn !== undefined) {
        if (typeof beforeIn !== 'string' || !/^\d+$/.test(beforeIn)) return yield* new BadRequest({ message: 'before must be an integer' })
        before = Number(beforeIn)
      }
      const loc = yield* locate(id)
      return pageOf((yield* readView(id, loc)).messages, before, limit)
    })

  // ---- run tracking: settled size + auto title -----------------------------------------------------

  /** Once, after the first settled run, if unnamed. pi's `set_session_name` re-checks right before naming. */
  const maybeTitle = (loc: Loc) =>
    Effect.gen(function*() {
      if (titled.has(loc.file)) return
      const view = yield* sessions.read(loc.file)
      const users = view.messages.filter((m) => m.role === 'user')
      if (!view.info || view.info.name || users.length !== 1) { titled.add(loc.file); return }
      const textOf = (role: 'user' | 'assistant') =>
        (view.messages.find((m) => m.role === role)?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n')
      const reply = textOf('assistant')
      if (!reply) return // not settled into an answer yet: try again after the next run
      titled.add(loc.file)
      yield* piEffect(() => pi.autoTitle({ file: loc.file, cwd: loc.cwd, user: textOf('user'), reply, current: view.info!.model }))
      yield* remember(loc.file) // our own `session_info` line is not a foreign append
    }).pipe(Effect.ignore)

  /** Per file, once: after each settled run remember the size, and title after the first. */
  const track = (loc: Loc) => {
    if (tracked.has(loc.file)) return
    tracked.add(loc.file)
    let ran = pi.live(loc.file).status === 'running'
    const off = pi.subscribe(loc.file, (e: PiEvent) => {
      if (e.type !== 'live') return
      // Process gone (idle close, crash, release): drop the subscription; the next send tracks again.
      const gone = !pi.has(loc.file)
      if (gone) { off(); tracked.delete(loc.file) }
      if (e.live.status === 'running') { ran = true; return }
      if (!ran) return
      ran = false
      Effect.runFork(remember(loc.file).pipe(Effect.andThen(e.live.status === 'idle' && !gone ? maybeTitle(loc) : Effect.void), Effect.ignore))
    })
  }

  // ---- mutations ----------------------------------------------------------------------------------------

  const cwdAllowed = (cwd: string) =>
    cwd === chatsCwd ? Effect.succeed(true) : projects.byCwd(cwd).pipe(Effect.map((h) => !!h), Effect.orElseSucceed(() => false))

  const create = (body: unknown) =>
    Effect.gen(function*() {
      const b = (body ?? {}) as Record<string, unknown>
      const text = yield* need(() => str(b.text, 'text'))
      const model = yield* parseModel(b.model)
      if (b.cwd !== undefined && (typeof b.cwd !== 'string' || !b.cwd.startsWith('/'))) return yield* new BadRequest({ message: 'cwd must be an absolute path' })
      const cwd = typeof b.cwd === 'string' ? resolve(b.cwd) : chatsCwd
      if (!(yield* cwdAllowed(cwd))) return yield* new BadRequest({ message: 'cwd must be the chats folder or a project repo or worktree' })
      // Only set the model when the picker differs from pi's defaults.
      const def = pi.defaults()
      const differs = !!model && (!def || def.provider !== model.provider || def.modelId !== model.modelId
        || (model.thinkingLevel !== undefined && model.thinkingLevel !== def.thinkingLevel))
      const r = yield* piEffect(() => pi.start({ cwd, text, ...(differs ? { model } : {}) }))
      const loc = { file: r.sessionFile, cwd }
      // Handled by an extension: no session file will appear, so there is no chat to open.
      if (r.disposition === 'handled') return { id: null, disposition: 'handled' as const }
      pending.set(r.sessionId, { ...loc, text, model: model ?? def, createdAt: Date.now() })
      located.set(r.sessionId, loc)
      // Seen at creation, so the first reply shows as `done` until the chat is viewed.
      yield* db.run(UPSERT_SEEN, r.sessionId, Date.now())
      track(loc)
      return { id: r.sessionId, disposition: r.disposition }
    })

  /**
   * Single-writer gate before anything that spawns or talks to pi: herdr must answer (else 503) and must not
   * list the file (else 409). If someone else appended since our idle process last saw the file, close it so
   * the next spawn reloads.
   */
  const exclusive = (loc: Loc) =>
    Effect.gen(function*() {
      const agents = yield* herdr.agentsBySessionFile()
      if (agents.has(loc.file)) return yield* new Conflict({ message: 'This chat is open in a terminal' })
      if (pi.has(loc.file) && pi.live(loc.file).status !== 'running') {
        const known = lastSize.get(loc.file)
        if (known !== undefined && known !== (yield* sizeOf(loc.file))) yield* Effect.promise(() => pi.release(loc.file))
      }
      if (!pi.has(loc.file)) yield* remember(loc.file) // the process we spawn loads the file as it is now
    })

  const send = (id: string, body: unknown) =>
    Effect.gen(function*() {
      const b = (body ?? {}) as Record<string, unknown>
      const text = yield* need(() => str(b.text, 'text'))
      const requestId = yield* need(() => str(b.requestId, 'requestId', 200))
      const cached = answers.get(requestId)
      if (cached) return cached
      const loc = yield* locate(id)
      yield* exclusive(loc)
      const r = yield* piEffect(() => pi.send(loc.file, loc.cwd, text))
      track(loc)
      answers.set(requestId, r)
      if (answers.size > 200) answers.delete(answers.keys().next().value!)
      return r
    })

  const abort = (id: string) =>
    Effect.gen(function*() {
      const loc = yield* locate(id)
      return yield* piEffect(() => pi.abort(loc.file)) // only our own process can be aborted; no herdr needed
    })

  const patch = (id: string, body: unknown) =>
    Effect.gen(function*() {
      const m = yield* parseModel(body)
      if (!m) return yield* new BadRequest({ message: 'provider and modelId are required' })
      const loc = yield* locate(id)
      const known = (yield* piEffect(() => pi.models())).find((x) => x.provider === m.provider && x.modelId === m.modelId)
      if (!known) return yield* new BadRequest({ message: 'Unknown model' })
      if (m.thinkingLevel !== undefined && !known.thinkingLevels.includes(m.thinkingLevel)) return yield* new BadRequest({ message: 'Unsupported thinking level' })
      yield* exclusive(loc)
      yield* piEffect(() => pi.setModel(loc.file, loc.cwd, m))
      yield* remember(loc.file) // model_change lines are ours
      track(loc)
      return m
    })

  const seen = (id: string) =>
    Effect.gen(function*() {
      yield* locate(id)
      yield* db.run(UPSERT_SEEN, id, Date.now())
      return { ok: true as const }
    })

  const answerUi = (id: string, body: unknown) =>
    Effect.gen(function*() {
      const b = (body ?? {}) as Record<string, unknown>
      const requestId = yield* need(() => str(b.requestId, 'requestId', 200))
      if (b.value !== undefined && typeof b.value !== 'string') return yield* new BadRequest({ message: 'value must be a string' })
      if (b.confirmed !== undefined && typeof b.confirmed !== 'boolean') return yield* new BadRequest({ message: 'confirmed must be a boolean' })
      const loc = yield* locate(id)
      yield* piEffect(() => pi.answerDialog(loc.file, {
        requestId, value: b.value as string | undefined, confirmed: b.confirmed as boolean | undefined, cancelled: b.cancelled === true,
      })).pipe(Effect.catchTag('PiError', (e) =>
        Effect.fail(e.message === 'No such dialog' ? new Conflict({ message: 'That dialog is no longer pending' }) : e)))
      return { ok: true as const }
    })

  const openInTerminal = (id: string) =>
    Effect.gen(function*() {
      const loc = yield* locate(id)
      if ((yield* herdr.agentsBySessionFile()).has(loc.file)) return yield* new Conflict({ message: 'This chat is already open in a terminal' })
      if (pi.has(loc.file)) {
        const live = pi.live(loc.file)
        if (live.status === 'running' || live.dialog) return yield* new Conflict({ message: 'piano is running this chat; wait until it is idle' })
        yield* Effect.promise(() => pi.release(loc.file)) // idle: hand the file over
        if (pi.has(loc.file)) return yield* new Conflict({ message: 'piano is running this chat; wait until it is idle' })
      }
      const view = yield* readView(id, loc)
      const cwd = view.info?.cwd ?? loc.cwd
      let workspaceId: string
      if (cwd === chatsCwd) {
        // shortcut: the chats folder is no git repo, so its workspace is found again only by this in-memory memo; a restart makes a new one.
        workspaceId = chatsWorkspace ??= yield* herdr.ensureWorkspace(chatsCwd, 'chats')
      } else {
        const hit = yield* projects.byCwd(cwd).pipe(Effect.mapError(() => new BadRequest({ message: 'Could not resolve the project' })))
        if (!hit) return yield* new BadRequest({ message: 'cwd is not part of a project' })
        workspaceId = hit.worktree?.workspaceId ?? (yield* herdr.ensureWorkspace(hit.repo, basename(hit.repo)))
      }
      const label = (view.info?.title ?? 'chat').replace(/^[-\s]+/, '').slice(0, 60) || 'chat'
      const r = yield* herdr.openInTerminal(workspaceId, cwd, label, id)
      return { workspaceId, ...r }
    })

  /** Trash (pi's own way of deleting from /resume), only inside the session's own dir, only when nobody holds it. */
  const remove = (id: string) =>
    Effect.gen(function*() {
      const loc = yield* locate(id)
      if ((yield* herdr.agentsBySessionFile()).has(loc.file) || pi.has(loc.file)) return yield* new Conflict({ message: 'This chat is in use' })
      if (!loc.file.endsWith('.jsonl') || dirname(loc.file) !== sessions.dirFor(loc.cwd) || !existsSync(loc.file)) {
        return yield* new NotFound({ message: 'Chat not found' })
      }
      yield* Effect.tryPromise({
        try: () => new Promise<void>((ok, fail) => execFile(trashBin, [loc.file], { timeout: 10_000 }, (e) => (e ? fail(e) : ok()))),
        catch: () => new Conflict({ message: 'Could not move the chat to the trash' }),
      })
      located.delete(id); pending.delete(id); lastSize.delete(loc.file); titled.delete(loc.file)
      yield* db.run('DELETE FROM session_seen WHERE session_id = ?', id).pipe(Effect.ignore)
      return { ok: true as const }
    })

  const models = () =>
    piEffect(() => pi.models()).pipe(Effect.map((m): ModelsResponse => ({ models: m, defaults: pi.defaults() })))

  // ---- SSE -----------------------------------------------------------------------------------------------

  /**
   * Frames for one chat. First frame: the last page, or with `since` every message with `seq >= since`
   * (`reset` when the cursor is beyond the file). Later frames only when something changed. Finalizers
   * (fs.watch, poll timer, pi + herdr subscriptions) run when the stream ends or is interrupted.
   */
  const watch = (id: string, since?: number): Effect.Effect<Stream.Stream<ChatUpdate>, NotFound> =>
    Effect.gen(function*() {
      const loc = yield* locate(id)
      return Stream.callback<ChatUpdate>((queue) =>
        Effect.gen(function*() {
          let prev: SessionView | undefined
          let agents = yield* agentMap
          let lastKey = ''
          let notes: NonNullable<ChatUpdate['notify']> = []
          let busy = false; let again = false; let closed = false

          const frame = Effect.gen(function*() {
            const { view, changed, reset } = yield* followView(id, loc, prev)
            const agent = agents?.get(loc.file)
            const live = liveOf(loc.file, agent)
            const owner = ownerOf(loc.file, agents)
            const q = pi.queued(loc.file)
            const rest = {
              live, owner,
              ...(agent ? { terminal: { workspaceId: agent.workspaceId, paneId: agent.paneId } } : {}),
              status: statusFor(loc.file, agent, view.info?.lastAssistantAt, (yield* seenMap).get(id)),
              queued: owner === 'piano' ? [...q.steering, ...q.followUp] : [],
            }
            const key = JSON.stringify(rest)
            const first = prev === undefined
            let messages = changed
            let isReset = reset
            if (first) {
              const last = view.messages.at(-1)?.seq ?? 0
              if (since === undefined) messages = pageOf(view.messages).messages
              else if (since > last) { isReset = true; messages = pageOf(view.messages).messages }
              else messages = view.messages.filter((m) => m.seq >= since) // `>=`: the cursor message may have gained a tool result
            } else if (reset) messages = pageOf(view.messages).messages
            prev = view
            const notify = notes; notes = []
            if (!first && !messages.length && !isReset && !notify.length && key === lastKey) return
            lastKey = key
            Queue.offerUnsafe(queue, {
              messages, cursor: view.messages.at(-1)?.seq ?? 0, ...(isReset ? { reset: true as const } : {}),
              ...rest, ...(notify.length ? { notify } : {}),
            })
          })

          const tick = async () => {
            if (busy) { again = true; return }
            busy = true
            try {
              do { again = false; await Effect.runPromise(frame.pipe(Effect.ignore)) } while (again && !closed)
            } finally { busy = false }
          }

          yield* Effect.acquireRelease(
            Effect.sync(() => { try { return fsWatch(loc.file, () => void tick()) } catch { return undefined } }),
            (w) => Effect.sync(() => w?.close()),
          )
          // The poll covers a file that does not exist yet and fs.watch gaps.
          yield* Effect.acquireRelease(
            Effect.sync(() => setInterval(() => void tick(), 1000)),
            (t) => Effect.sync(() => { closed = true; clearInterval(t) }),
          )
          yield* Effect.acquireRelease(
            Effect.sync(() => pi.subscribe(loc.file, (e) => {
              if (e.type === 'notify') notes.push({ message: e.message, notifyType: e.level })
              void tick()
            })),
            (off) => Effect.sync(off),
          )
          yield* Effect.acquireRelease(
            herdr.subscribe((s: AgentSnapshot) => { agents = s.online ? s.agents : undefined; void tick() }),
            (off) => Effect.sync(off),
          )
          yield* Effect.promise(tick) // first frame right away
        }))
    })

  return { list, get, entries, create, send, abort, patch, seen, answerUi, openInTerminal, remove, models, watch }
}

export class Chats extends Context.Service<Chats, ReturnType<typeof makeChats>>()('piano/services/Chats') {
  static readonly layer = Layer.effect(
    Chats,
    Effect.gen(function*() {
      const { chatsCwd } = yield* AppConfig
      return Chats.of(makeChats({
        db: yield* Db, sessions: yield* Sessions, pi: yield* Pi, herdr: yield* Herdr, projects: yield* Projects, chatsCwd,
      }))
    }),
  )
}
