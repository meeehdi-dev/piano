import type { ChatSummary } from '#shared/types/chat'

/** A live, seen or terminal mark made after the poll started wins over the polled row (the response may predate it). */
export const withMarks = (
  c: ChatSummary,
  startedAt: number,
  live?: { status: 'running' | 'blocked'; at: number },
  seenAt = 0,
  terminal?: { running: boolean; at: number },
): ChatSummary => {
  const status =
    live && live.at >= startedAt ? live.status : c.status === 'done' && seenAt >= startedAt ? 'idle' : c.status
  const row = status === c.status ? c : { ...c, status }
  return terminal && terminal.at >= startedAt ? { ...row, terminal: terminal.running || undefined } : row
}
