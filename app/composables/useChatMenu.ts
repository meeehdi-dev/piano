import type { ChatSummary } from '#shared/types/chat'

/** Light per-row part of the chat actions (state + menu items only); confirmations live in useRowActions. */
export const useChatMenu = () => {
  const chatPending = useState<{ chat: ChatSummary; onDone?: () => unknown } | undefined>('ra-chat')
  const moveChat = useState<{ chat: ChatSummary; onDone?: () => unknown } | undefined>('ra-move-chat')
  const moveBranch = useState('ra-move-branch', () => '')
  const moveError = useState('ra-move-error', () => '')
  const moveToken = useState('ra-move-token', () => 0) // bumps on each open

  const closeWtChat = useState<{ chat: ChatSummary; onDone?: () => unknown; all?: ChatSummary[] } | undefined>(
    'ra-closewt-chat',
  )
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
  const { projects } = useProjects()
  const { chats, reorder: reorderChats } = useChats()
  const toast = useToast()
  const track = useTrack()
  const copyId = (c: ChatSummary) => {
    track('chat.copy-id')
    return navigator.clipboard.writeText(c.id).then(
      () => toast.add({ title: 'Chat id copied' }),
      () => toast.add({ title: 'Could not copy the id', color: 'error' }),
    )
  }
  const chatItems = (c: ChatSummary, onDone?: () => unknown, siblings?: string[]) => [
    [
      ...(siblings?.includes(c.id)
        ? [
            {
              label: 'Move up',
              icon: 'i-lucide-arrow-up',
              disabled: siblings[0] === c.id,
              onSelect: () => {
                const n = shiftKey(siblings, c.id, -1)
                if (n) void reorderChats(n)
              },
            },
            {
              label: 'Move down',
              icon: 'i-lucide-arrow-down',
              disabled: siblings.at(-1) === c.id,
              onSelect: () => {
                const n = shiftKey(siblings, c.id, 1)
                if (n) void reorderChats(n)
              },
            },
          ]
        : []),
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
  }
}
