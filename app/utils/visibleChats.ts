import type { ChatSummary } from '#shared/types/chat'

/** Active chats (manual order) plus the open chat; the rest are reachable via the agent/project menu's "Search chats". */
export const visibleChats = (list: ChatSummary[], openId?: string) => ({
  shown: list.filter((c) => c.active || c.id === openId),
})
