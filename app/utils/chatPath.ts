import type { ChatSummary } from '#shared/types/chat'

/** New-chat page for the place a chat lives in (repo, project, or the Chats bucket). */
export const newChatPath = (c: Pick<ChatSummary, 'repo' | 'project'>) =>
  c.repo ? `/?cwd=${encodeURIComponent(c.repo)}` : c.project ? `/?project=${encodeURIComponent(c.project)}` : '/'
