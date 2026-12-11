import type { ChatSummary } from '#shared/types/chat'
import type { Agent } from '#shared/types/agent'
import type { Project } from '#shared/types/project'

/** Row actions (chats, projects) shared by the sidebar and the project page; dialogs live in RowActionDialogs.vue. */
export const useRowActions = () => {
  const toast = useToast()
  const route = useRoute()
  const { remove: removeChat, moveToWorktree, closeWorktree, editChat: patchChat, moveTo, suggestTitle, refresh: refreshChats } = useChats()
  const { guard } = useTrust()
  const { projects, refresh: refreshProjects, refreshGit, reorder: reorderProjects, reorderRepos } = useProjects()
  const { agents, remove: removeAgent, reorder: reorderAgents } = useAgents()
  /** Move up / down items for `key` within `keys`. */
  const moveItems = (keys: string[], key: string, reorder: (k: string[]) => unknown) => [
    { label: 'Move up', icon: 'i-lucide-arrow-up', disabled: keys[0] === key, onSelect: () => { const n = shiftKey(keys, key, -1); if (n) void reorder(n) } },
    { label: 'Move down', icon: 'i-lucide-arrow-down', disabled: keys.at(-1) === key, onSelect: () => { const n = shiftKey(keys, key, 1); if (n) void reorder(n) } },
  ]

  const { closeWtChat, closeWtError, closeWtToken, askCloseWorktree, editChat, editName, editIcon, editError, editToken, moveToChat, moveToTarget, moveToError, moveToToken, chatsCwd, askEditChat, askMoveTo, chatPending, moveChat, moveBranch, moveError, moveToken, askDeleteChat, askMoveChat, chatItems } = useChatMenu()
  const chatDeleting = useState('ra-chat-deleting', () => false)
  const projectPending = useState<Project | undefined>('ra-project-delete')
  const projectDeleting = useState('ra-project-deleting', () => false)
  const formOpen = useState('ra-form-open', () => false)
  const formToken = useState('ra-form-token', () => 0) // bumps on each open
  const formProject = useState<Project | undefined>('ra-form-project')
  const pickerProject = useState<Project | undefined>('ra-picker-project')
  const pickerOpen = useState('ra-picker-open', () => false)
  const pickerBusy = useState('ra-picker-busy', () => false)

  const agentPending = useState<Agent | undefined>('ra-agent-delete')
  const agentDeleting = useState('ra-agent-deleting', () => false)
  const agentFormOpen = useState('ra-agent-form-open', () => false)
  const agentFormToken = useState('ra-agent-form-token', () => 0)
  const formAgent = useState<Agent | undefined>('ra-agent-form-agent')

  const moveBusy = useState('ra-move-busy', () => false)
  const editSaving = useState('ra-edit-saving', () => false)
  const editSuggesting = useState('ra-edit-suggesting', () => false)
  const moveToBusy = useState('ra-moveto-busy', () => false)
  const closeWtBusy = useState('ra-closewt-busy', () => false)

  const fail = (e: unknown, fallback: string) => {
    const m = apiError(e, fallback)
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  }

  const askDeleteProject = (p: Project) => { projectPending.value = p }
  const openProjectForm = (p?: Project) => { formProject.value = p; formToken.value++; formOpen.value = true }
  const askDeleteAgent = (a: Agent) => { agentPending.value = a }
  const openAgentForm = (a?: Agent) => { formAgent.value = a; agentFormToken.value++; agentFormOpen.value = true }
  const openRepoPicker = (p: Project) => { pickerProject.value = p; pickerOpen.value = true }

  const deleteChat = async (chat: ChatSummary, onDone?: () => unknown) => {
    if (chatDeleting.value) return
    chatDeleting.value = true
    try {
      await removeChat(chat.id)
      if (chatPending.value?.chat.id === chat.id) chatPending.value = undefined
      if (route.path === `/chat/${chat.id}`) await navigateTo(newChatPath(chat))
      await refreshChats()
      await onDone?.()
    } catch (e) { fail(e, 'Could not delete the chat.') } finally { chatDeleting.value = false }
  }

  const confirmDeleteChat = () => chatPending.value && deleteChat(chatPending.value.chat, chatPending.value.onDone)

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
      if (newId) moveDraft(`chat:${pending.chat.id}`, `chat:${newId}`)
      if (newId && route.path === `/chat/${pending.chat.id}`) await navigateTo(`/chat/${newId}`)
      await refreshChats()
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not move the chat.')
      if (m.code !== 'cancelled' && moveToken.value === token) moveError.value = m.message
    } finally { moveBusy.value = false }
  }

  const regenerate = async () => {
    const pending = editChat.value
    if (!pending || editSuggesting.value) return
    const token = editToken.value
    editSuggesting.value = true
    editError.value = ''
    try {
      const s = await suggestTitle(pending.chat.id)
      if (editToken.value !== token) return
      if (s.title) editName.value = s.title
      if (s.icon) editIcon.value = s.icon
    } catch (e) {
      const m = apiError(e, 'Could not suggest a title.')
      if (m.code !== 'cancelled' && editToken.value === token) editError.value = m.message
    } finally { if (editToken.value === token) editSuggesting.value = false }
  }

  const track = useTrack()
  const confirmEditChat = async () => {
    const pending = editChat.value
    const name = editName.value.trim()
    if (!pending || !name || editSaving.value) return
    const body: { name?: string, icon?: string | null } = {}
    if (name !== (pending.chat.title || '')) body.name = name
    if (editIcon.value !== (pending.chat.icon ?? null)) body.icon = editIcon.value
    editSaving.value = true
    editError.value = ''
    const token = editToken.value
    try {
      if (Object.keys(body).length) await guard(() => patchChat(pending.chat.id, body))
      if ('name' in body) track('chat.rename')
      if ('icon' in body) track('chat.icon-change')
      if (editToken.value === token) editChat.value = undefined
      await refreshChats()
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not save the chat.')
      if (m.code !== 'cancelled' && editToken.value === token) editError.value = m.message
    } finally { editSaving.value = false }
  }

  const confirmMoveTo = async () => {
    const pending = moveToChat.value
    const cwd = moveToTarget.value
    if (!pending || !cwd || moveToBusy.value) return
    moveToBusy.value = true
    moveToError.value = ''
    const token = moveToToken.value
    try {
      const newId = await guard(() => moveTo(pending.chat.id, cwd))
      if (moveToToken.value === token) moveToChat.value = undefined
      if (newId) moveDraft(`chat:${pending.chat.id}`, `chat:${newId}`)
      if (newId && route.path === `/chat/${pending.chat.id}`) await navigateTo(`/chat/${newId}`)
      await refreshChats()
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not move the chat.')
      if (m.code !== 'cancelled' && moveToToken.value === token) moveToError.value = m.message
    } finally { moveToBusy.value = false }
  }

  const confirmCloseWorktree = async () => {
    const pending = closeWtChat.value
    if (!pending || closeWtBusy.value) return
    closeWtBusy.value = true
    closeWtError.value = ''
    const token = closeWtToken.value
    try {
      const r = await guard(() => closeWorktree(pending.chat.id))
      if (closeWtToken.value === token) closeWtChat.value = undefined
      if (r) {
        moveDraft(`chat:${pending.chat.id}`, `chat:${r.id}`)
        if (route.path === `/chat/${pending.chat.id}`) await navigateTo(`/chat/${r.id}`)
        if (r.branchKept) toast.add({ title: `Branch ${pending.chat.branch} was kept: ${r.branchKept}`, color: 'warning' })
      }
      await Promise.all([refreshChats(), refreshGit()])
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not close the worktree.')
      if (m.code !== 'cancelled' && closeWtToken.value === token) closeWtError.value = m.message
    } finally { closeWtBusy.value = false }
  }

  const confirmDeleteProject = async () => {
    const p = projectPending.value
    if (!p || projectDeleting.value) return
    projectDeleting.value = true
    try {
      await $fetch(`/api/projects/${p.id}`, { method: 'DELETE' })
      if (projectPending.value?.id === p.id) projectPending.value = undefined
      await refreshProjects()
    } catch (e) { fail(e, 'Could not delete the project.') } finally { projectDeleting.value = false }
  }

  const confirmDeleteAgent = async () => {
    const a = agentPending.value
    if (!a || agentDeleting.value) return
    agentDeleting.value = true
    try {
      await removeAgent(a.id)
      if (agentPending.value?.id === a.id) agentPending.value = undefined
      if (route.path === '/' && route.query.agent === a.id) await navigateTo('/')
    } catch (e) { fail(e, 'Could not delete the agent.') } finally { agentDeleting.value = false }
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

  const repoPending = useState<{ project: Project, path: string } | undefined>('ra-repo-remove')
  const repoRemoving = useState('ra-repo-removing', () => false)
  const confirmRemoveRepo = async () => {
    const r = repoPending.value
    if (!r || repoRemoving.value) return
    repoRemoving.value = true
    try {
      await $fetch(`/api/projects/${r.project.id}/repos`, { method: 'DELETE', query: { path: r.path } })
      if (repoPending.value === r) repoPending.value = undefined
      await refreshProjects()
    } catch (e) { fail(e, 'Could not remove the repo.') } finally { repoRemoving.value = false }
  }
  const repoItems = (p: Project, path: string) => [[
    ...moveItems(p.repos.map(r => r.path), path, k => reorderRepos(p.id, k)),
    { label: 'Remove repo', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => { repoPending.value = { project: p, path } } },
  ]]

  const projectItems = (p: Project) => [[
    ...moveItems(projects.value.map(x => x.id), p.id, reorderProjects),
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openProjectForm(p) },
    { label: 'Add repo…', icon: 'i-lucide-folder-plus', onSelect: () => openRepoPicker(p) },
    { label: 'Delete project', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteProject(p) },
  ]]

  const agentItems = (a: Agent) => [[
    ...moveItems(agents.value.map(x => x.id), a.id, reorderAgents),
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openAgentForm(a) },
    { label: 'Delete agent', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteAgent(a) },
  ]]

  return {
    agentItems, openAgentForm, confirmDeleteAgent, agentPending, agentDeleting, agentFormOpen, agentFormToken, formAgent,
    editChat, editName, editIcon, editError, editSaving, editSuggesting, askEditChat, regenerate, confirmEditChat,
    moveToChat, moveToTarget, moveToError, moveToBusy, chatsCwd, askMoveTo, confirmMoveTo,
    closeWtChat, closeWtError, closeWtBusy, askCloseWorktree, confirmCloseWorktree,
    chatItems, projectItems, repoItems, repoPending, repoRemoving, confirmRemoveRepo, askDeleteChat, askMoveChat, confirmMoveChat, moveChat, moveBranch, moveBusy, moveError, askDeleteProject, openProjectForm, openRepoPicker, addPickedRepo,
    confirmDeleteChat, deleteChat, confirmDeleteProject,
    chatPending, chatDeleting, projectPending, projectDeleting, formOpen, formToken, formProject, pickerProject, pickerOpen, pickerBusy,
  }
}
