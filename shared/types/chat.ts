/** DTOs shared by the chats API (server/api/chats/**) and the chat UI. */

export type ChatPart = { type: 'text'; text: string } | { type: 'reasoning'; text: string }

export interface ChatMessage {
  /** Durable entry id; ascending = chronological. Use it as the key and to dedupe. */
  id: number
  role: 'user' | 'assistant'
  parts: ChatPart[]
  /** Epoch ms. */
  createdAt: number
  /** Present when the model's answer failed (provider error). */
  error?: string
}

export interface ChatLive {
  /** Streamed partial answer so far (empty when idle). */
  text: string
  thinking?: string
  status: 'idle' | 'running' | 'error'
  /** Set when status is 'error': why the last run ended without an answer. */
  error?: string
}

export interface ChatSummary { id: string; title: string; createdAt: number; updatedAt: number }
export interface ChatDetail { id: string; title: string; model: { provider: string; modelId: string } | null }

/** GET /api/chats/:id/entries */
export interface ChatEntriesPage {
  /** Oldest first. */
  messages: ChatMessage[]
  hasMore: boolean
  /** Pass as `before` to load the page of older messages. Absent when the page is empty. */
  before?: number
}

/** SSE `event: update` payload. */
export interface ChatUpdate {
  /** Messages newer than anything sent on this connection (never repeats an id). */
  messages: ChatMessage[]
  live: ChatLive
  /** Highest entry id seen (message or not). Reconnect with `?since=<cursor>`. */
  cursor: number
  /** True when `since` was too old to resume without a gap: replace local messages with `messages`, then load older via `entries?before=`. */
  reset?: true
}
