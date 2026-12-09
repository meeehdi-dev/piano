import type { ChatSummary } from '#shared/types/chat'

/** Add `k` to the list, or remove it when present. */
export const toggleKey = (list: string[], k: string) => list.includes(k) ? list.filter(x => x !== k) : [...list, k]

/**
 * Sidebar branch keys whose chat list contains `c` (mirrors the lists in the layout):
 * `agent:<id>`, `project:<id>`, `repo:<path>` and the `repos:<projectId>` branch that holds that repo.
 * `inBucket` = the chat is listed under General (`agent:general`).
 */
export const chatKeys = (c: Pick<ChatSummary, 'agent' | 'project' | 'repo'>, projects: { id: string, repos: { path: string }[] }[], inBucket: boolean) => [
  ...(inBucket ? ['agent:general'] : []),
  ...(c.agent ? [`agent:${c.agent}`] : []),
  ...(c.project ? [`project:${c.project}`] : []),
  ...(c.repo ? [`repo:${c.repo}`, ...projects.filter(p => p.repos.some(r => r.path === c.repo)).map(p => `repos:${p.id}`)] : []),
]
