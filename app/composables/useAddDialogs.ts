import type { Project } from '#shared/types/project'

/** Open state of the sidebar project modals (AddDialogs.vue). Agents are edited in the settings modal. */
export const useAddDialogs = () => ({
  projectAddOpen: useState('projectAddOpen', () => false),
  projectEdit: useState<Project | undefined>('projectEdit'),
})
