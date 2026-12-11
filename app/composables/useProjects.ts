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
  const put = async (url: string, body: object, what: string) => {
    try { await $fetch(url, { method: 'PUT', body }) } catch { useToast().add({ title: `Could not reorder ${what}`, color: 'error' }) }
    await refresh()
  }
  /** Optimistic reorder. */
  const reorder = async (ids: string[]) => {
    const by = new Map(projects.value.map(p => [p.id, p]))
    projects.value = ids.flatMap(id => by.get(id) ?? [])
    await put('/api/projects/order', { ids }, 'projects')
  }
  const reorderRepos = async (id: string, paths: string[]) => {
    projects.value = projects.value.map(p => p.id === id ? { ...p, repos: paths.flatMap(path => p.repos.find(r => r.path === path) ?? []) } : p)
    await put(`/api/projects/${id}/repos/order`, { paths }, 'repos')
  }
  return { projects, refresh, gitStats, refreshGit, fetchGit, create, update, reorder, reorderRepos }
}
