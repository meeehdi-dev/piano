import type { ChatSummary } from '#shared/types/chat'
import type { Agent } from '#shared/types/agent'
import type { Project } from '#shared/types/project'

/** Row actions (chats, projects) shared by the sidebar and the project page; dialogs live in RowActionDialogs.vue. */
export const useRowActions = () => {
  const toast = useToast()
  const route = useRoute()
  const {
    remove: removeChat,
    moveToWorktree,
    closeWorktree,
    editChat: patchChat,
    moveTo,
    suggestTitle,
    refresh: refreshChats,
  } = useChats()
  const { guard } = useTrust()
  const {
    projects,
    gitStats,
    refresh: refreshProjects,
    refreshGit,
    refreshWorktrees,
    reorder: reorderProjects,
  } = useProjects()
  const { agents, remove: removeAgent, reorder: reorderAgents } = useAgents()
  /** Move up / down items for `key` within `keys`. */
  const moveItems = (keys: string[], key: string, reorder: (k: string[]) => unknown) => [
    {
      label: 'Move up',
      icon: 'i-lucide-arrow-up',
      disabled: keys[0] === key,
      onSelect: () => {
        const n = shiftKey(keys, key, -1)
        if (n) void reorder(n)
      },
    },
    {
      label: 'Move down',
      icon: 'i-lucide-arrow-down',
      disabled: keys.at(-1) === key,
      onSelect: () => {
        const n = shiftKey(keys, key, 1)
        if (n) void reorder(n)
      },
    },
  ]

  const {
    closeWtChat,
    closeWtError,
    closeWtToken,
    closeWtMode,
    askCloseWorktree,
    editChat,
    editName,
    editIcon,
    editError,
    editToken,
    moveToChat,
    moveToTarget,
    moveToError,
    moveToToken,
    askEditChat,
    askMoveTo,
    chatPending,
    moveChat,
    moveBranch,
    moveError,
    moveToken,
    askDeleteChat,
    askMoveChat,
    chatItems,
  } = useChatMenu()
  const chatDeleting = useState('ra-chat-deleting', () => false)
  const projectPending = useState<Project | undefined>('ra-project-delete')
  const projectDeleting = useState('ra-project-deleting', () => false)
  const { projectAddOpen, projectEdit } = useAddDialogs()
  const settingsModal = useSettingsModal()

  const agentPending = useState<Agent | undefined>('ra-agent-delete')
  const agentDeleting = useState('ra-agent-deleting', () => false)

  const moveBusy = useState('ra-move-busy', () => false)
  const editSaving = useState('ra-edit-saving', () => false)
  const editSuggesting = useState('ra-edit-suggesting', () => false)
  const moveToBusy = useState('ra-moveto-busy', () => false)
  const closeWtBusy = useState('ra-closewt-busy', () => false)
  /** Unmerged and/or dirty worktree → closing discards work (`merged`/`files` from the git poll). */
  const closeWtDiscard = computed(() => {
    const s = gitStats.value[closeWtChat.value?.chat.cwd ?? '']
    return { notMerged: !s?.merged, files: s?.files ?? 0 }
  })
  const closeWtIsDiscard = () => closeWtDiscard.value.notMerged || closeWtDiscard.value.files > 0

  const fail = (e: unknown, fallback: string) => {
    const m = apiError(e, fallback)
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  }

  const askDeleteProject = (p: Project) => {
    projectPending.value = p
  }
  const openProjectForm = (p?: Project) => {
    if (p) projectEdit.value = p
    else projectAddOpen.value = true
  }
  const askDeleteAgent = (a: Agent) => {
    agentPending.value = a
  }
  const openAgentForm = (a?: Agent) => settingsModal.open('agents', a?.id ?? 'new')

  const deleteChat = async (chat: ChatSummary, onDone?: () => unknown) => {
    if (chatDeleting.value) return
    chatDeleting.value = true
    try {
      await removeChat(chat.id)
      if (chatPending.value?.chat.id === chat.id) chatPending.value = undefined
      if (route.path === `/chat/${chat.id}`) await navigateTo(newChatPath(chat))
      await refreshChats()
      await onDone?.()
    } catch (e) {
      fail(e, 'Could not delete the chat.')
    } finally {
      chatDeleting.value = false
    }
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
      await Promise.all([refreshChats(), refreshWorktrees()])
      await pending.onDone?.()
    } catch (e) {
      const m = apiError(e, 'Could not move the chat.')
      if (m.code !== 'cancelled' && moveToken.value === token) moveError.value = m.message
    } finally {
      moveBusy.value = false
    }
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
    } finally {
      if (editToken.value === token) editSuggesting.value = false
    }
  }

  const track = useTrack()
  const confirmEditChat = async () => {
    const pending = editChat.value
    const name = editName.value.trim()
    if (!pending || !name || editSaving.value) return
    const body: { name?: string; icon?: string | null } = {}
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
    } finally {
      editSaving.value = false
    }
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
    } finally {
      moveToBusy.value = false
    }
  }

  const confirmCloseWorktree = async () => {
    const pending = closeWtChat.value
    if (!pending || closeWtBusy.value) return
    closeWtBusy.value = true
    closeWtError.value = ''
    const token = closeWtToken.value
    try {
      if (closeWtMode.value === 'trash' && !pending.chat.missing) {
        // No fork, so no trust flow.
        const r = await closeWorktree(pending.chat.id, closeWtIsDiscard(), true)
        const ids = r.trashed ?? []
        const here = ids.find((id) => route.path === `/chat/${id}`)
        if (here && pending.chat.project) await navigateTo(`/?project=${encodeURIComponent(pending.chat.project)}`)
        else if (here) await navigateTo('/')
        if (r.branchKept)
          toast.add({ title: `Branch ${pending.chat.branch} was kept: ${r.branchKept}`, color: 'warning' })
        if (closeWtToken.value === token) closeWtChat.value = undefined
        await Promise.all([refreshChats(), refreshGit(), refreshWorktrees()])
        await pending.onDone?.()
        return
      }
      // A removed worktree moves all its chats back, one by one; stop at the first failure.
      for (const c of pending.all ?? [pending.chat]) {
        const r = await guard(() => closeWorktree(c.id, !c.missing && closeWtIsDiscard()))
        if (!r) break
        if (!r.id) continue
        moveDraft(`chat:${c.id}`, `chat:${r.id}`)
        if (route.path === `/chat/${c.id}`) await navigateTo(`/chat/${r.id}`)
        if (r.branchKept) toast.add({ title: `Branch ${c.branch} was kept: ${r.branchKept}`, color: 'warning' })
      }
      if (closeWtToken.value === token) closeWtChat.value = undefined
      await Promise.all([refreshChats(), refreshGit(), refreshWorktrees()])
      await pending.onDone?.()
    } catch (e) {
      void Promise.all([refreshChats(), refreshWorktrees()])
      const m = apiError(e, 'Could not close the worktree.')
      if (m.code !== 'cancelled' && closeWtToken.value === token) closeWtError.value = m.message
    } finally {
      closeWtBusy.value = false
    }
  }

  const confirmDeleteProject = async () => {
    const p = projectPending.value
    if (!p || projectDeleting.value) return
    projectDeleting.value = true
    try {
      await $fetch(`/api/projects/${encodeURIComponent(p.path)}`, { method: 'DELETE' })
      if (projectPending.value?.path === p.path) projectPending.value = undefined
      await refreshProjects()
    } catch (e) {
      fail(e, 'Could not delete the project.')
    } finally {
      projectDeleting.value = false
    }
  }

  const confirmDeleteAgent = async () => {
    const a = agentPending.value
    if (!a || agentDeleting.value) return
    agentDeleting.value = true
    try {
      await removeAgent(a.id)
      if (agentPending.value?.id === a.id) agentPending.value = undefined
      if (route.path === '/' && route.query.agent === a.id) await navigateTo('/')
    } catch (e) {
      fail(e, 'Could not delete the agent.')
    } finally {
      agentDeleting.value = false
    }
  }

  const projectItems = (p: Project) => [
    [
      ...moveItems(
        projects.value.map((x) => x.path),
        p.path,
        reorderProjects,
      ),
      { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openProjectForm(p) },
      {
        label: 'Delete project',
        icon: 'i-lucide-trash-2',
        color: 'error' as const,
        onSelect: () => askDeleteProject(p),
      },
    ],
  ]

  const agentItems = (a: Agent) => [
    [
      ...moveItems(
        agents.value.filter(isSidebarAgent).map((x) => x.id),
        a.id,
        reorderAgents,
      ),
      { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openAgentForm(a) },
      { label: 'Delete agent', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteAgent(a) },
    ],
  ]

  return {
    agentItems,
    openAgentForm,
    confirmDeleteAgent,
    agentPending,
    agentDeleting,
    editChat,
    editName,
    editIcon,
    editError,
    editSaving,
    editSuggesting,
    askEditChat,
    regenerate,
    confirmEditChat,
    moveToChat,
    moveToTarget,
    moveToError,
    moveToBusy,
    askMoveTo,
    confirmMoveTo,
    closeWtChat,
    closeWtError,
    closeWtMode,
    closeWtBusy,
    closeWtDiscard,
    askCloseWorktree,
    confirmCloseWorktree,
    chatItems,
    projectItems,
    askDeleteChat,
    askMoveChat,
    confirmMoveChat,
    moveChat,
    moveBranch,
    moveBusy,
    moveError,
    askDeleteProject,
    openProjectForm,
    confirmDeleteChat,
    deleteChat,
    confirmDeleteProject,
    chatPending,
    chatDeleting,
    projectPending,
    projectDeleting,
  }
}
