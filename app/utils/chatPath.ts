import type { ChatSummary } from '#shared/types/chat'

/** New-chat page for the place a chat lives in (project, or agent). */
export const newChatPath = (c: Pick<ChatSummary, 'project' | 'agent'>) =>
  c.project ? `/?project=${encodeURIComponent(c.project)}` : c.agent ? `/?agent=${encodeURIComponent(c.agent)}` : '/'
