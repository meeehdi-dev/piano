import type { ChatSummary } from '#shared/types/chat'
import type { Agent } from '#shared/types/agent'
import { isSidebarAgent } from '../../shared/types/agent'
import { visibleChats } from './visibleChats'
import type { Project, Worktree } from '#shared/types/project'

export interface PaletteItem {
  id: string
  label: string
  icon: string
  suffix?: string
  to: string
}

const base = (p: string) => p.split('/').filter(Boolean).pop() || p

/** Global palette data: the sidebar's chats (same predicate) and the new-chat targets (same links as the sidebar). */
export const paletteItems = (
  chats: ChatSummary[],
  agents: Agent[],
  projects: Project[],
  worktrees: Worktree[],
  openId?: string,
) => {
  // Leftover chats (deleted/sub agents, removed projects) have no sidebar row.
  const sidebarAgents = new Set(agents.filter(isSidebarAgent).map((a) => a.id))
  const underSidebarRow = (c: ChatSummary) =>
    (!!c.agent && sidebarAgents.has(c.agent)) || projects.some((p) => p.path === c.project)
  const projectName = (path?: string) => projects.find((p) => p.path === path)?.name
  const suffix = (c: ChatSummary) => {
    if (c.agent) return agents.find((a) => a.id === c.agent)?.name
    const name = projectName(c.project)
    return name && c.branch && c.cwd !== c.project ? `${name}: ${base(c.cwd)}` : name
  }
  return {
    chats: visibleChats(chats.filter(underSidebarRow), openId).shown.map((c): PaletteItem => ({
      id: c.id,
      label: c.title || 'New chat',
      icon: `i-lucide-${c.icon ?? 'message-square'}`,
      suffix: suffix(c),
      to: `/chat/${c.id}`,
    })),
    newChat: [
      ...agents.filter(isSidebarAgent).map((a): PaletteItem => ({
        id: `agent:${a.id}`,
        label: a.name,
        icon: `i-lucide-${a.icon ?? 'bot'}`,
        to: `/?agent=${a.id}`,
      })),
      ...projects.map((p): PaletteItem => ({
        id: `project:${p.path}`,
        label: p.name,
        icon: `i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`,
        to: `/?project=${encodeURIComponent(p.path)}`,
      })),
      ...worktrees
        .filter((w) => !w.missing)
        .map((w): PaletteItem => ({
          id: `worktree:${w.cwd}`,
          label: base(w.cwd),
          icon: 'i-lucide-git-branch',
          suffix: projectName(w.project),
          to: `/?worktree=${encodeURIComponent(w.cwd)}`,
        })),
    ],
  }
}
