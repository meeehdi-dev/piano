import type { ChatSummary } from '#shared/types/chat'

/** New-chat page for the place a chat lives in (repo, project, agent, or General). */
export const newChatPath = (c: Pick<ChatSummary, 'repo' | 'project' | 'agent'>) =>
  c.repo ? `/?cwd=${encodeURIComponent(c.repo)}` : c.project ? `/?project=${encodeURIComponent(c.project)}` : c.agent && c.agent !== 'general' ? `/?agent=${encodeURIComponent(c.agent)}` : '/'
