import type { ChatSummary } from '#shared/types/chat'

/** A live mark (or markSeen) made after the poll started wins over the polled status (the response may predate it). */
export const withMarks = (
  c: ChatSummary,
  startedAt: number,
  live?: { status: 'running' | 'blocked'; at: number },
  seenAt = 0,
): ChatSummary =>
  live && live.at >= startedAt
    ? c.status === live.status
      ? c
      : { ...c, status: live.status }
    : c.status === 'done' && seenAt >= startedAt
      ? { ...c, status: 'idle' }
      : c
