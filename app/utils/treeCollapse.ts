import type { ChatSummary } from '#shared/types/chat'

/** Add `k` to the list, or remove it when present. */
export const toggleKey = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k])

/** Sidebar branch keys whose chat list contains `c` (mirrors the lists in the layout): `agent:<id>`, `project:<path>`, `worktree:<cwd>`. */
export const chatKeys = (c: Pick<ChatSummary, 'agent' | 'project' | 'cwd' | 'branch'>) => [
  ...(c.agent ? [`agent:${c.agent}`] : []),
  ...(c.project ? [`project:${c.project}`] : []),
  ...(c.project && c.branch ? [`worktree:${c.cwd}`] : []),
]
