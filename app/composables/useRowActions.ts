import type { ChatSummary } from '#shared/types/chat'
import type { Project } from '#shared/types/project'

/** Row actions (chats, projects) shared by the sidebar and the project page; dialogs live in RowActionDialogs.vue. */
export const useRowActions = () => {
  const toast = useToast()
  const route = useRoute()
  const { remove: removeChat, moveToWorktree, refresh: refreshChats } = useChats()
  const { guard } = useTrust()
  const { refresh: refreshProjects } = useProjects()

  const { chatPending, moveChat, moveBranch, moveError, moveToken, askDeleteChat, askMoveChat, chatItems } = useChatMenu()
  const chatDeleting = useState('ra-chat-deleting', () => false)
  const projectPending = useState<Project | undefined>('ra-project-delete')
  const projectDeleting = useState('ra-project-deleting', () => false)
  const formOpen = useState('ra-form-open', () => false)
  const formToken = useState('ra-form-token', () => 0) // bumps on each open
  const formProject = useState<Project | undefined>('ra-form-project')
  const pickerProject = useState<Project | undefined>('ra-picker-project')
  const pickerOpen = useState('ra-picker-open', () => false)
  const pickerBusy = useState('ra-picker-busy', () => false)

  const moveBusy = useState('ra-move-busy', () => false)

  const fail = (e: unknown, fallback: string) => {
    const m = apiError(e, fallback)
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  }

  const askDeleteProject = (p: Project) => { projectPending.value = p }
  const openProjectForm = (p?: Project) => { formProject.value = p; formToken.value++; formOpen.value = true }
  const openRepoPicker = (p: Project) => { pickerProject.value = p; pickerOpen.value = true }

  const confirmDeleteChat = async () => {
    const pending = chatPending.value
    if (!pending || chatDeleting.value) return
    chatDeleting.value = true
    try {
      await removeChat(pending.chat.id)
      if (chatPending.value?.chat.id === pending.chat.id) chatPending.value = undefined
      if (route.path === `/chat/${pending.chat.id}`) await navigateTo('/')
      await refreshChats()
      await pending.onDone?.()
    } catch (e) { fail(e, 'Could not delete the chat.') } finally { chatDeleting.value = false }
  }

  const confirmMoveChat = async () => {
    const pending = moveChat.value
    const branch = moveBranch.value.trim()
    if (!pending || !branch || moveBusy.value) return
    moveBusy.value = true
    moveError.value = ''
    const token = moveToken.value
    try {
      const newId = await guard(() => moveToWorktree(pending.chat.id, branch))
      if (moveToken.value === token) moveChat.value = undefined
      if (newId && route.path === `/chat/${pending.chat.id}`) await navigateTo(`/chat/${newId}`)
      await refreshChats()
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not move the chat.')
      if (m.code !== 'cancelled' && moveToken.value === token) moveError.value = m.message
    } finally { moveBusy.value = false }
  }

  const confirmDeleteProject = async () => {
    const p = projectPending.value
    if (!p || projectDeleting.value) return
    projectDeleting.value = true
    try {
      await $fetch(`/api/projects/${p.id}`, { method: 'DELETE' })
      if (projectPending.value?.id === p.id) projectPending.value = undefined
      if (route.path === `/project/${p.id}`) await navigateTo('/')
      await refreshProjects()
    } catch (e) { fail(e, 'Could not delete the project.') } finally { projectDeleting.value = false }
  }

  const addPickedRepo = async (path: string) => {
    const p = pickerProject.value
    if (!p || pickerBusy.value) return
    pickerBusy.value = true
    try {
      await $fetch(`/api/projects/${p.id}/repos`, { method: 'POST', body: { path } })
      await refreshProjects()
      if (pickerProject.value?.id === p.id) pickerOpen.value = false
    } catch (e) { fail(e, 'Could not add the repo.') } finally { pickerBusy.value = false }
  }

  const projectItems = (p: Project) => [[
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openProjectForm(p) },
    { label: 'Add repo…', icon: 'i-lucide-folder-plus', onSelect: () => openRepoPicker(p) },
    { label: 'Delete project', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteProject(p) },
  ]]

  return {
    chatItems, projectItems, askDeleteChat, askMoveChat, confirmMoveChat, moveChat, moveBranch, moveBusy, moveError, askDeleteProject, openProjectForm, openRepoPicker, addPickedRepo,
    confirmDeleteChat, confirmDeleteProject,
    chatPending, chatDeleting, projectPending, projectDeleting, formOpen, formToken, formProject, pickerProject, pickerOpen, pickerBusy,
  }
}
