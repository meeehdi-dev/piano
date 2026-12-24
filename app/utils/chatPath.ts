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

/** Where a chat stands in a chat list; `inactive` = closed (not on the sidebar active list). */
export const chatListState = (id: string, list: Pick<ChatSummary, 'id' | 'active'>[]) => {
  const c = list.find((x) => x.id === id)
  return !c ? 'absent' : c.active ? 'active' : 'inactive'
}
