import type { GitStat, Project } from '#shared/types/project'

/** Shared project list (sidebar). Call refresh() after create/delete. */
export const useProjects = () => {
  const projects = useState<Project[]>('projects', () => [])
  const refresh = async () => {
    try { projects.value = await $fetch<Project[]>('/api/projects') } catch { /* keep the stale list */ }
  }
  const gitStats = useState<Record<string, GitStat>>('gitStats', () => ({}))
  const refreshGit = async () => {
    try { gitStats.value = await $fetch<Record<string, GitStat>>('/api/git-status') } catch { /* keep the stale stats */ }
  }
  const fetchGit = async () => {
    await $fetch('/api/git-status/fetch', { method: 'POST' }).catch(() => {})
    await refreshGit()
  }
  const create = async (name: string, icon?: string | null) => {
    const p = await $fetch<Project>('/api/projects', { method: 'POST', body: { name, ...(icon ? { icon } : {}) } })
    void refresh()
    return p
  }
  const update = async (id: string, patch: { name?: string, icon?: string | null }) => {
    const p = await $fetch<Project>(`/api/projects/${id}`, { method: 'PATCH', body: patch })
    void refresh()
    return p
  }
  return { projects, refresh, gitStats, refreshGit, fetchGit, create, update }
}
