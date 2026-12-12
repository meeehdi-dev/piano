import type { ChatStatus, ChatSummary } from '#shared/types/chat'

/** Ids that were running/blocked in `prev` and are done/idle in `next`. New ids and an empty prev (first load) never count. */
export const finished = (prev: Map<string, ChatStatus>, next: ChatSummary[] | Map<string, ChatStatus>): string[] => {
  const entries = Array.isArray(next) ? next.map((c) => [c.id, c.status] as const) : [...next]
  return entries
    .filter(([id, s]) => {
      const p = prev.get(id)
      return (p === 'running' || p === 'blocked') && (s === 'done' || s === 'idle')
    })
    .map(([id]) => id)
}
