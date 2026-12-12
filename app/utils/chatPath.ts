import type { ChatSummary } from '#shared/types/chat'

/** New-chat page for the place a chat lives in (worktree, project, or agent). */
export const newChatPath = (c: Pick<ChatSummary, 'project' | 'agent' | 'cwd' | 'branch' | 'missing'>) =>
  c.branch && !c.missing
    ? `/?worktree=${encodeURIComponent(c.cwd)}`
    : c.project
      ? `/?project=${encodeURIComponent(c.project)}`
      : c.agent
        ? `/?agent=${encodeURIComponent(c.agent)}`
        : '/'
