import type { EntryRecord, JsonObject } from '@earendil-works/pi-durable'
import type { ChatLive, ChatModel, ChatStatus, ChatMessage, ChatPart, ChatUpdate } from '../../shared/types/chat'

export const DEFAULT_TITLE = 'New chat'
export const MAX_TEXT = 100_000
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** First 60 characters of the first line of text, whitespace collapsed. */
export const deriveTitle = (text?: string): string => {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  return t ? Array.from(t).slice(0, 60).join('') : DEFAULT_TITLE
}

/** Nullable timestamps from the chat row. running > done > idle. */
export const chatStatus = (r: { run_started_at?: number | null; run_ended_at?: number | null; seen_at?: number | null }): ChatStatus => {
  const ended = r.run_ended_at ?? 0
  return (r.run_started_at ?? 0) > ended ? 'running' : ended > (r.seen_at ?? 0) ? 'done' : 'idle'
}

/** Model output → chat title: no quotes/punctuation/`Title:` prefix, ≤6 words, ≤60 chars. '' = unusable. */
export const cleanTitle = (raw: string): string => {
  const edge = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu
  const t = raw.replace(/\s+/g, ' ').trim().replace(edge, '').replace(/^title\s*:/i, '').replace(edge, '')
  return Array.from(t.split(' ').slice(0, 6).join(' ')).slice(0, 60).join('').replace(edge, '')
}

/** Request body → ChatModel, or an error message. */
export const parseChatModel = (v: unknown): ChatModel | string => {
  const m = v as { provider?: unknown; modelId?: unknown; thinkingLevel?: unknown } | null
  if (!m || typeof m !== 'object' || typeof m.provider !== 'string' || !m.provider || typeof m.modelId !== 'string' || !m.modelId) return 'model needs provider and modelId'
  if (m.thinkingLevel !== undefined && (typeof m.thinkingLevel !== 'string' || !m.thinkingLevel)) return 'thinkingLevel must be a string'
  return { provider: m.provider, modelId: m.modelId, ...(m.thinkingLevel ? { thinkingLevel: m.thinkingLevel as string } : {}) }
}

/** Returns an error message, or undefined when valid. */
export const validateMessage = (text: unknown, requestId: unknown): string | undefined =>
  typeof text !== 'string' || !text.trim() ? 'Message is empty'
    : text.length > MAX_TEXT ? 'Message is too long'
    : typeof requestId !== 'string' || !UUID_RE.test(requestId) ? 'requestId must be a UUID'
    : undefined

type Block = { type?: string; text?: string; thinking?: string }

const parts = (content: unknown): ChatPart[] => {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const out: ChatPart[] = []
  for (const b of content as Block[]) {
    if (b?.type === 'text' && b.text) out.push({ type: 'text', text: b.text })
    else if (b?.type === 'thinking' && b.thinking) out.push({ type: 'reasoning', text: b.thinking })
  }
  return out
}

/** pi.user / pi.assistant entries → message; everything else (tool, system, bookkeeping) is ignored. */
export const toMessage = (e: EntryRecord): ChatMessage | undefined => {
  if (e.kind !== 'pi.user' && e.kind !== 'pi.assistant') return undefined
  const m = e.model?.[0] as { role?: string; content?: unknown; timestamp?: number; stopReason?: string; errorMessage?: string } | undefined
  if (!m) return undefined
  const p = parts(m.content)
  const error = e.kind === 'pi.assistant' && m.stopReason === 'error' ? (m.errorMessage || 'The request failed') : undefined
  if (!p.length && !error) return undefined
  return {
    id: e.id as number,
    role: e.kind === 'pi.user' ? 'user' : 'assistant',
    parts: p,
    createdAt: typeof m.timestamp === 'number' ? m.timestamp : 0,
    ...(error ? { error } : {}),
  }
}

export const toMessages = (entries: ReadonlyArray<EntryRecord>): ChatMessage[] =>
  entries.flatMap((e) => toMessage(e) ?? [])

/** `docs["pi.live"]` → live state. Streamed partial = generation.message; `run` present = busy. */
export const toLive = (live: JsonObject | undefined): ChatLive => {
  const l = (live ?? {}) as { run?: unknown; generation?: { message?: { content?: unknown } }; runFailure?: { reason?: string; detail?: string } }
  const ps = parts(l.generation?.message?.content)
  const text = ps.filter((p) => p.type === 'text').map((p) => p.text).join('')
  const thinking = ps.filter((p) => p.type === 'reasoning').map((p) => p.text).join('')
  const f = l.runFailure
  const failed = !l.run && f && f.reason !== 'aborted'
  return {
    text,
    ...(thinking ? { thinking } : {}),
    status: l.run ? 'running' : failed ? 'error' : 'idle',
    ...(failed ? { error: f.detail || 'The run failed' } : {}),
  }
}

/**
 * Turns successive watch views into updates that never repeat or skip a message.
 * `since` = last entry id the client has (or undefined). The window is requested from since+1, so a view whose
 * `before` is past `since` means entries were skipped: the first update is flagged `reset`.
 */
export const makeUpdater = (since?: number) => {
  let last = since ?? 0
  let first = true
  return (v: { entries: ReadonlyArray<EntryRecord>; before?: number; live?: JsonObject }): ChatUpdate => {
    const gap = first && since !== undefined && v.before !== undefined && v.before > since
    first = false
    const fresh = v.entries.filter((e) => (e.id as number) > last)
    for (const e of fresh) last = Math.max(last, e.id as number)
    // A gap means entries older than the window were skipped: the cursor still moves to the newest entry.
    if (gap && v.before !== undefined) last = Math.max(last, v.before)
    return { messages: toMessages(fresh), live: toLive(v.live), cursor: last, ...(gap ? { reset: true as const } : {}) }
  }
}
