import type { ChatSummary } from '#shared/types/chat'

/** Light per-row part of the chat actions (state + menu items only); confirmations live in useRowActions. */
export const useChatMenu = () => {
  const chatPending = useState<{ chat: ChatSummary, onDone?: () => unknown } | undefined>('ra-chat')
  const moveChat = useState<{ chat: ChatSummary, onDone?: () => unknown } | undefined>('ra-move-chat')
  const moveBranch = useState('ra-move-branch', () => '')
  const moveError = useState('ra-move-error', () => '')
  const moveToken = useState('ra-move-token', () => 0) // bumps on each open

  const askDeleteChat = (chat: ChatSummary, onDone?: () => unknown) => { chatPending.value = { chat, onDone } }
  const askMoveChat = (chat: ChatSummary, onDone?: () => unknown) => {
    moveChat.value = { chat, onDone }
    moveBranch.value = slug(chat.title || '') || `chat-${chat.id.slice(0, 8)}`
    moveError.value = ''
    moveToken.value++
  }
  const { projects } = useProjects()
  const chatItems = (c: ChatSummary, onDone?: () => unknown) => [[
    ...(c.repo && !c.branch && projects.value.some(p => p.repos.some(r => r.path === c.repo)) ? [{ label: 'Move to worktree…', icon: 'i-lucide-git-fork', onSelect: () => askMoveChat(c, onDone) }] : []),
    { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => askDeleteChat(c, onDone) },
  ]]

  return { chatPending, moveChat, moveBranch, moveError, moveToken, askDeleteChat, askMoveChat, chatItems }
}
