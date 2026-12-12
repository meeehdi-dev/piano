import type { ChatSummary } from '#shared/types/chat'

/** Active chats (manual order) plus the open chat; the rest are reachable via search. */
export const visibleChats = (list: ChatSummary[], openId?: string) => {
  const shown = list.filter((c) => c.active || c.id === openId)
  return { shown, hidden: list.length - shown.length }
}
