import type { Project } from '#shared/types/project'

/** Shared project list (sidebar). Call refresh() after create/delete. */
export const useProjects = () => {
  const projects = useState<Project[]>('projects', () => [])
  const refresh = async () => {
    try { projects.value = await $fetch<Project[]>('/api/projects') } catch { /* keep the stale list */ }
  }
  const create = async (name: string) => {
    const p = await $fetch<Project>('/api/projects', { method: 'POST', body: { name } })
    void refresh()
    return p
  }
  return { projects, refresh, create }
}
