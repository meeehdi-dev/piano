import type { GitStat, Project, Worktree, ProjectCreate, ProjectPatch, ProjectReorder } from '#shared/types/project'

/** Shared project list (sidebar). Call refresh() after create/delete. */
export const useProjects = () => {
  const projects = useState<Project[]>('projects', () => [])
  const refresh = async () => {
    try {
      projects.value = await $fetch<Project[]>('/api/projects')
    } catch {
      /* keep the stale list */
    }
  }
  const worktrees = useState<Worktree[]>('worktrees', () => [])
  const refreshWorktrees = async () => {
    try {
      worktrees.value = await $fetch<Worktree[]>('/api/worktrees')
    } catch {
      /* keep the stale list */
    }
  }
  const gitStats = useState<Record<string, GitStat>>('gitStats', () => ({}))
  const refreshGit = async () => {
    try {
      gitStats.value = await $fetch<Record<string, GitStat>>('/api/git-status')
    } catch {
      /* keep the stale stats */
    }
  }
  const fetchGit = async () => {
    await $fetch('/api/git-status/fetch', { method: 'POST' }).catch(() => {})
    await refreshGit()
  }
  const create = async (body: ProjectCreate) => {
    const p = await $fetch<Project>('/api/projects', { method: 'POST', body })
    await refresh()
    return p
  }
  const update = async (path: string, patch: ProjectPatch) => {
    const p = await $fetch<Project>(`/api/projects/${encodeURIComponent(path)}`, { method: 'PATCH', body: patch })
    await refresh()
    return p
  }
  /** Optimistic reorder; `paths` = every project in the new order. */
  const reorder = async (paths: string[]) => {
    const by = new Map(projects.value.map((p) => [p.path, p]))
    projects.value = paths.flatMap((path) => by.get(path) ?? [])
    try {
      await $fetch('/api/projects/order', { method: 'PUT', body: { paths } satisfies ProjectReorder })
    } catch {
      useToast().add({ title: 'Could not reorder projects', color: 'error' })
    }
    await refresh()
  }
  return { projects, refresh, worktrees, refreshWorktrees, gitStats, refreshGit, fetchGit, create, update, reorder }
}
