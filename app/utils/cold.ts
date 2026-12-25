import type { ChatSummary } from '#shared/types/chat'

const COLD_MS = 3_600_000 // the Claude Code prompt cache lifetime is 1 hour

/** The chat's prompt cache has probably expired: the next message reads the whole context again. */
export const isCold = (chat: Pick<ChatSummary, 'status' | 'updatedAt'>, now: number): boolean =>
  chat.status === 'idle' && now - chat.updatedAt >= COLD_MS
