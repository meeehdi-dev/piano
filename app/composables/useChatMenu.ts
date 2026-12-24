import type { ChatSummary } from '#shared/types/chat'

/** Light per-row part of the chat actions (state + menu items only); confirmations live in useRowActions. */
export const useChatMenu = () => {
  /** The chat behind the delete dialog; `archive` = the same dialog confirms an archive. */
  const chatPending = useState<{ chat: ChatSummary; onDone?: () => unknown; archive?: true } | undefined>('ra-chat')
  const moveChat = useState<{ chat: ChatSummary; onDone?: () => unknown } | undefined>('ra-move-chat')
  const moveBranch = useState('ra-move-branch', () => '')
  const moveError = useState('ra-move-error', () => '')
  const moveToken = useState('ra-move-token', () => 0) // bumps on each open

  const closeWtChat = useState<
    | {
        chat?: ChatSummary
        wt?: { cwd: string; project: string; branch: string }
        onDone?: () => unknown
        all?: ChatSummary[]
      }
    | undefined
  >('ra-closewt-chat')
  const closeWtError = useState('ra-closewt-error', () => '')
  const closeWtToken = useState('ra-closewt-token', () => 0)
  const closeWtMode = useState<'move' | 'trash'>('ra-closewt-mode', () => 'move')

  const editChat = useState<{ chat: ChatSummary; onDone?: () => unknown } | undefined>('ra-edit-chat')
  const editName = useState('ra-edit-name', () => '')
  const editIcon = useState<string | null>('ra-edit-icon', () => null)
  const editError = useState('ra-edit-error', () => '')
  const editToken = useState('ra-edit-token', () => 0)
  const moveToChat = useState<{ chat: ChatSummary; onDone?: () => unknown } | undefined>('ra-moveto-chat')
  const moveToTarget = useState('ra-moveto-target', () => '')
  const moveToError = useState('ra-moveto-error', () => '')
  const moveToToken = useState('ra-moveto-token', () => 0)

  const askEditChat = (chat: ChatSummary, onDone?: () => unknown) => {
    editChat.value = { chat, onDone }
    editName.value = chat.title || ''
    editIcon.value = chat.icon ?? null
    editError.value = ''
    editToken.value++
  }
  const askMoveTo = (chat: ChatSummary, onDone?: () => unknown) => {
    moveToChat.value = { chat, onDone }
    moveToTarget.value = ''
    moveToError.value = ''
    moveToToken.value++
  }
  const askDeleteChat = (chat: ChatSummary, onDone?: () => unknown) => {
    chatPending.value = { chat, onDone }
  }
  const askMoveChat = (chat: ChatSummary, onDone?: () => unknown) => {
    moveChat.value = { chat, onDone }
    moveBranch.value = slug(chat.title || '') || `chat-${chat.id.slice(0, 8)}`
    moveError.value = ''
    moveToken.value++
  }
  const askCloseWorktree = (chat: ChatSummary, onDone?: () => unknown, all?: ChatSummary[]) => {
    closeWtChat.value = { chat, onDone, all }
    closeWtError.value = ''
    // Live worktree with other chats: moving back is refused, so default to trashing them all.
    closeWtMode.value =
      !chat.missing && chats.value.some((c) => c.id !== chat.id && c.cwd === chat.cwd) ? 'trash' : 'move'
    closeWtToken.value++
  }
  /** Live worktree with no chats. */
  const askCloseWorktreeAt = (wt: { cwd: string; project: string; branch: string }) => {
    closeWtChat.value = { wt }
    closeWtError.value = ''
    closeWtToken.value++
  }
  const { projects } = useProjects()
  const { chats, closeChat } = useChats()
  const toast = useToast()
  const route = useRoute()
  const closeNow = (c: ChatSummary) => {
    const here = route.path === `/chat/${c.id}`
    closeChat(c.id).catch((e) => toast.add({ title: apiError(e, 'Could not close the chat.').message, color: 'error' }))
    if (here) void navigateTo(newChatPath(c))
  }
  /** The one archive path (row button, Ctrl+D). It ends the chat's shell, so ask first if one runs. */
  const archiveChat = (c: ChatSummary) => {
    if (c.terminal) chatPending.value = { chat: c, archive: true }
    else closeNow(c)
  }
  const confirmArchive = () => {
    const p = chatPending.value
    if (!p?.archive) return
    chatPending.value = undefined
    closeNow(p.chat)
  }
  const copyId = (c: ChatSummary) => {
    return navigator.clipboard.writeText(c.id).then(
      () => toast.add({ title: 'Chat id copied' }),
      () => toast.add({ title: 'Could not copy the id', color: 'error' }),
    )
  }
  const chatItems = (c: ChatSummary, onDone?: () => unknown) => [
    [
      { label: 'Edit…', icon: 'i-lucide-pencil', onSelect: () => askEditChat(c, onDone) },
      { label: 'Move to…', icon: 'i-lucide-folder-input', onSelect: () => askMoveTo(c, onDone) },
      ...(c.project && !c.branch && c.cwd === c.project && projects.value.find((p) => p.path === c.project)?.git
        ? [{ label: 'Move to worktree…', icon: 'i-lucide-git-fork', onSelect: () => askMoveChat(c, onDone) }]
        : []),
      ...(c.branch
        ? [
            c.missing
              ? { label: 'Move back to project…', icon: 'i-lucide-undo-2', onSelect: () => askCloseWorktree(c, onDone) }
              : {
                  label: 'Close worktree…',
                  icon: 'i-lucide-git-branch-minus',
                  onSelect: () => askCloseWorktree(c, onDone),
                },
          ]
        : []),
      {
        label: 'Copy id',
        icon: 'i-lucide-copy',
        onSelect: () => {
          void copyId(c)
        },
      },
      { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteChat(c, onDone) },
    ],
  ]

  return {
    closeWtChat,
    closeWtError,
    closeWtToken,
    closeWtMode,
    askCloseWorktree,
    askCloseWorktreeAt,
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
    archiveChat,
    confirmArchive,
    chatItems,
  }
}
