import { randomBytes, randomUUID } from 'node:crypto'
import { Cause, Effect, Stream } from 'effect'
import type { ChatDetail, ChatEntriesPage, ChatModel, ChatSummary, ChatUpdate } from '../../shared/types/chat'
import { chatStatus, deriveTitle, DEFAULT_TITLE, makeUpdater, toMessages, validateMessage } from '../utils/entries'
import { Agent } from './Agent'
import { Db } from './Db'
import { BadRequest, NotFound } from './Errors'
import { ModelAccess } from './ModelAccess'

/**
 * Chat use-cases as plain Effect functions over Db + Agent + ModelAccess (no Layer).
 * Every function takes the owner's `userId`; a chat of another user is a NotFound.
 */
interface Row {
  id: string; user_id: string; conversation_id: string; title: string; created_at: number; updated_at: number
  title_auto: number; run_started_at: number | null; run_ended_at: number | null; seen_at: number | null
  model_provider: string | null; model_id: string | null; thinking_level: string | null
}

const row = (userId: string, id: string) =>
  Effect.gen(function*() {
    const r = yield* (yield* Db).get<Row>('SELECT * FROM chat WHERE id = ? AND user_id = ?', id, userId)
    return r ?? (yield* new NotFound({ message: 'Chat not found' }))
  })

/** Chats whose run-end task is live in this process. */
const tracking = new Set<string>()

/**
 * Background: wait for the run to end → run_ended_at → auto-title. Never fails; at most one task per chat.
 * The end is written only for the run that was awaited (`run_started_at` unchanged). The slot is released
 * before the (slow) title step, and a send that landed meanwhile is tracked again.
 */
const track = (r: Pick<Row, 'id' | 'conversation_id' | 'run_started_at'>): Effect.Effect<void, never, Agent | Db> => {
  if (tracking.has(r.id)) return Effect.void
  tracking.add(r.id)
  let released = false
  const release = () => { released = true; tracking.delete(r.id) }
  return Effect.gen(function*() {
    const agent = yield* Agent
    const db = yield* Db
    const started = r.run_started_at // the run this task awaits, captured by the caller before the wait
    yield* agent.waitIdle(r.conversation_id)
    yield* db.run('UPDATE chat SET run_ended_at = ? WHERE id = ? AND run_started_at IS ?', Date.now(), r.id, started)
    release()
    const cur = yield* db.get<Row>('SELECT * FROM chat WHERE id = ?', r.id)
    if (!cur) return
    if (cur.run_started_at !== started) return yield* track({ ...r, run_started_at: cur.run_started_at })
    if (!cur.title_auto) return
    const a = yield* agent.agentOf(r.conversation_id)
    if (!a.model) return
    const title = yield* agent.title(r.conversation_id, a.model)
    yield* db.run('UPDATE chat SET title = ?, title_auto = 0 WHERE id = ? AND title_auto = 1', title, r.id)
  }).pipe(
    Effect.catchCause((c) => Effect.sync(() => console.error(`[piano] chat ${r.id} background task failed: ${Cause.pretty(c).slice(0, 300)}`))),
    Effect.ensuring(Effect.sync(() => { if (!released) release() })),
    Effect.forkDetach,
    Effect.asVoid,
  )
}

/** The model must be listed and the level supported by it. */
const checkModel = (m: ChatModel) =>
  Effect.gen(function*() {
    const found = (yield* (yield* Agent).listModels().pipe(Effect.mapError((e) => new BadRequest({ message: e.message }))))
      .find((o) => o.provider === m.provider && o.modelId === m.modelId)
    if (!found) return yield* new BadRequest({ message: 'Unknown model' })
    if (m.thinkingLevel !== undefined && !(found.thinkingLevels as ReadonlyArray<string>).includes(m.thinkingLevel)) {
      return yield* new BadRequest({ message: 'Unsupported thinking level' })
    }
  })

const send = (userId: string, id: string, text: string, requestId: string) =>
  Effect.gen(function*() {
    const bad = validateMessage(text, requestId)
    if (bad) return yield* new BadRequest({ message: bad })
    const r = yield* row(userId, id)
    yield* (yield* Agent).submit(r.conversation_id, text, requestId)
    const now = Date.now()
    yield* (yield* Db).run(
      `UPDATE chat SET updated_at = ?, run_started_at = ?, title = CASE WHEN title = ? THEN ? ELSE title END WHERE id = ?`,
      now, now, DEFAULT_TITLE, deriveTitle(text), id,
    )
    yield* track({ ...r, run_started_at: now })
  })

export const Chats = {
  list: (userId: string) =>
    Effect.gen(function*() {
      const rows = yield* (yield* Db).all<Row>('SELECT * FROM chat WHERE user_id = ? ORDER BY updated_at DESC', userId)
      // After a restart, chats still marked running get their task back.
      for (const r of rows) if (chatStatus(r) === 'running') yield* track(r)
      return rows.map((r): ChatSummary => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at, status: chatStatus(r) }))
    }),

  create: (userId: string, text?: string, model?: ChatModel) =>
    Effect.gen(function*() {
      const bad = text === undefined ? undefined : validateMessage(text, randomUUID())
      if (bad) return yield* new BadRequest({ message: bad })
      const access = yield* (yield* ModelAccess).get()
      if (!access?.provider || !access.modelId) return yield* new BadRequest({ message: 'Connect a model first (Settings → model)' })
      const chosen: ChatModel = model ?? {
        provider: access.provider,
        modelId: access.modelId,
        ...(access.thinkingLevel ? { thinkingLevel: access.thinkingLevel } : {}),
      }
      if (model) yield* checkModel(model)
      const conversationId = yield* (yield* Agent).createChat({
        model: { provider: chosen.provider, modelId: chosen.modelId },
        ...(chosen.thinkingLevel ? { thinkingLevel: chosen.thinkingLevel as never } : {}),
      })
      const id = randomBytes(12).toString('base64url')
      const now = Date.now()
      yield* (yield* Db).run(
        `INSERT INTO chat (id, user_id, conversation_id, title, created_at, updated_at, model_provider, model_id, thinking_level)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, userId, conversationId, DEFAULT_TITLE, now, now, chosen.provider, chosen.modelId, chosen.thinkingLevel ?? null,
      )
      if (text !== undefined) yield* send(userId, id, text, randomUUID())
      return { id }
    }),

  /** `model` = this chat's own model. Chats from before per-chat models are backfilled once from the durable agent. */
  get: (userId: string, id: string) =>
    Effect.gen(function*() {
      const r = yield* row(userId, id)
      let model: ChatModel | null = null
      if (r.model_provider && r.model_id) {
        model = { provider: r.model_provider, modelId: r.model_id, ...(r.thinking_level ? { thinkingLevel: r.thinking_level } : {}) }
      } else {
        const a = yield* (yield* Agent).agentOf(r.conversation_id)
        if (a.model) {
          model = { provider: a.model.provider, modelId: a.model.modelId, thinkingLevel: a.thinkingLevel }
          yield* (yield* Db).run(
            'UPDATE chat SET model_provider = ?, model_id = ?, thinking_level = ? WHERE id = ?',
            model.provider, model.modelId, a.thinkingLevel, id,
          )
        }
      }
      return { id: r.id, title: r.title, model } satisfies ChatDetail
    }),

  /** Applies from the next request (allowed mid-run). */
  setModel: (userId: string, id: string, model: ChatModel) =>
    Effect.gen(function*() {
      const r = yield* row(userId, id)
      yield* checkModel(model)
      yield* (yield* Agent).configure(r.conversation_id, {
        model: { provider: model.provider, modelId: model.modelId },
        thinkingLevel: (model.thinkingLevel ?? null) as never,
      })
      yield* (yield* Db).run(
        'UPDATE chat SET model_provider = ?, model_id = ?, thinking_level = ? WHERE id = ?',
        model.provider, model.modelId, model.thinkingLevel ?? null, id,
      )
      return model
    }),

  seen: (userId: string, id: string) =>
    Effect.gen(function*() {
      yield* row(userId, id)
      yield* (yield* Db).run('UPDATE chat SET seen_at = ? WHERE id = ?', Date.now(), id)
    }),

  /** Removes the chat row only: the durable conversation stays in durable.sqlite (pi-durable has no delete). */
  remove: (userId: string, id: string) =>
    Effect.gen(function*() {
      yield* row(userId, id)
      yield* (yield* Db).run('DELETE FROM chat WHERE id = ? AND user_id = ?', id, userId)
    }),

  entries: (userId: string, id: string, opts: { before?: number; limit: number }) =>
    Effect.gen(function*() {
      const r = yield* row(userId, id)
      const page = yield* (yield* Agent).entries(r.conversation_id, opts)
      return {
        messages: toMessages(page.entries),
        hasMore: page.hasMore,
        ...(page.entries[0] ? { before: page.entries[0].id as number } : {}),
      } satisfies ChatEntriesPage
    }),

  send,

  abort: (userId: string, id: string) =>
    Effect.gen(function*() {
      const r = yield* row(userId, id)
      yield* (yield* Agent).abort(r.conversation_id)
    }),

  /** Updates since entry `since` (exclusive): first value = catch-up, then one per commit. */
  watch: (userId: string, id: string, since?: number) =>
    Stream.unwrap(
      Effect.gen(function*() {
        const r = yield* row(userId, id)
        const agent = yield* Agent
        const update = makeUpdater(since)
        return agent.watch(r.conversation_id, since === undefined ? undefined : { from: since + 1 }).pipe(
          Stream.map((v): ChatUpdate => update(v)),
        )
      }),
    ),
}
