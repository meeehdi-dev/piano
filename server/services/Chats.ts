import { randomBytes, randomUUID } from 'node:crypto'
import { Effect, Stream } from 'effect'
import type { ChatDetail, ChatEntriesPage, ChatSummary, ChatUpdate } from '../../shared/types/chat'
import { deriveTitle, DEFAULT_TITLE, makeUpdater, toMessages, validateMessage } from '../utils/entries'
import { Agent } from './Agent'
import { Db } from './Db'
import { BadRequest, NotFound } from './Errors'
import { ModelAccess } from './ModelAccess'

/**
 * Chat use-cases as plain Effect functions over Db + Agent + ModelAccess (no Layer).
 * Every function takes the owner's `userId`; a chat of another user is a NotFound.
 */
interface Row { id: string; user_id: string; conversation_id: string; title: string; created_at: number; updated_at: number }

const row = (userId: string, id: string) =>
  Effect.gen(function*() {
    const r = yield* (yield* Db).get<Row>('SELECT * FROM chat WHERE id = ? AND user_id = ?', id, userId)
    return r ?? (yield* new NotFound({ message: 'Chat not found' }))
  })

const send = (userId: string, id: string, text: string, requestId: string) =>
  Effect.gen(function*() {
    const bad = validateMessage(text, requestId)
    if (bad) return yield* new BadRequest({ message: bad })
    const r = yield* row(userId, id)
    yield* (yield* Agent).submit(r.conversation_id, text, requestId)
    const now = Date.now()
    yield* (yield* Db).run(
      `UPDATE chat SET updated_at = ?, title = CASE WHEN title = ? THEN ? ELSE title END WHERE id = ?`,
      now, DEFAULT_TITLE, deriveTitle(text), id,
    )
  })

export const Chats = {
  list: (userId: string) =>
    Effect.gen(function*() {
      const rows = yield* (yield* Db).all<Row>('SELECT * FROM chat WHERE user_id = ? ORDER BY updated_at DESC', userId)
      return rows.map((r): ChatSummary => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at }))
    }),

  create: (userId: string, text?: string) =>
    Effect.gen(function*() {
      if (text !== undefined && validateMessage(text, randomUUID())) return yield* new BadRequest({ message: validateMessage(text, randomUUID())! })
      const access = yield* (yield* ModelAccess).get()
      if (!access?.provider || !access.modelId) return yield* new BadRequest({ message: 'Connect a model first (Settings → model)' })
      const conversationId = yield* (yield* Agent).createChat({
        model: { provider: access.provider, modelId: access.modelId },
        ...(access.thinkingLevel ? { thinkingLevel: access.thinkingLevel as never } : {}),
      })
      const id = randomBytes(12).toString('base64url')
      const now = Date.now()
      yield* (yield* Db).run(
        'INSERT INTO chat (id, user_id, conversation_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        id, userId, conversationId, DEFAULT_TITLE, now, now,
      )
      if (text !== undefined) yield* send(userId, id, text, randomUUID())
      return { id }
    }),

  /** `model` = the current default model: the chat table keeps no per-chat model (pi-durable holds the real one). */
  get: (userId: string, id: string) =>
    Effect.gen(function*() {
      const r = yield* row(userId, id)
      const a = yield* (yield* ModelAccess).get()
      return { id: r.id, title: r.title, model: a?.provider && a.modelId ? { provider: a.provider, modelId: a.modelId } : null } satisfies ChatDetail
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
