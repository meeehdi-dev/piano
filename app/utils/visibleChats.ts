import type { ChatSummary } from '#shared/types/chat'

/** Active chats (server order) plus the open chat; the rest are reachable via search. */
export const visibleChats = (list: ChatSummary[], openId?: string) => {
  const shown = list.filter(c => c.active || c.id === openId)
  return { shown, hidden: list.length - shown.length }
}

/** Bucket chats (input order kept) by local-day recency; empty groups are dropped. */
export const dateGroups = (list: ChatSummary[], now = Date.now()) => {
  const day = new Date(now).setHours(0, 0, 0, 0)
  const DAY = 86_400_000
  const out = [
    { label: 'Today', items: [] as ChatSummary[] },
    { label: 'Yesterday', items: [] as ChatSummary[] },
    { label: 'Previous 7 days', items: [] as ChatSummary[] },
    { label: 'Older', items: [] as ChatSummary[] },
  ]
  for (const c of list) {
    const g = c.updatedAt >= day ? 0 : c.updatedAt >= day - DAY ? 1 : c.updatedAt >= day - 7 * DAY ? 2 : 3
    out[g]!.items.push(c)
  }
  return out.filter(g => g.items.length)
}
