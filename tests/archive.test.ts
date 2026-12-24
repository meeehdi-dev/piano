import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatSummary } from '../shared/types/chat'
import { useChatMenu } from '../app/composables/useChatMenu'

const state = new Map<string, { value: unknown }>()
const closeChat = vi.fn(async () => {})
const navigateTo = vi.fn()
const route = { path: '/chat/a' }

beforeEach(() => {
  state.clear()
  vi.clearAllMocks()
  // Nuxt auto-imports
  vi.stubGlobal('useState', (key: string, init?: () => unknown) => {
    if (!state.has(key)) state.set(key, { value: init?.() })
    return state.get(key)
  })
  vi.stubGlobal('useChats', () => ({ chats: { value: [] }, closeChat }))
  vi.stubGlobal('useProjects', () => ({ projects: { value: [] } }))
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('navigateTo', navigateTo)
  vi.stubGlobal('newChatPath', () => '/?agent=x')
})

const chat = (id: string, terminal?: true) => ({ id, terminal }) as ChatSummary

describe('archiveChat', () => {
  it('archives at once without a terminal and leaves the open chat', () => {
    const menu = useChatMenu()
    menu.archiveChat(chat('a'))
    expect(closeChat).toHaveBeenCalledWith('a')
    expect(navigateTo).toHaveBeenCalledWith('/?agent=x')
    expect(menu.chatPending.value).toBeUndefined()
  })

  it('stays on the page when another chat is archived', () => {
    useChatMenu().archiveChat(chat('b'))
    expect(closeChat).toHaveBeenCalledWith('b')
    expect(navigateTo).not.toHaveBeenCalled()
  })

  it('asks first with a terminal; Cancel keeps the chat', () => {
    const menu = useChatMenu()
    menu.archiveChat(chat('a', true))
    expect(menu.chatPending.value).toEqual({ chat: chat('a', true), archive: true })
    menu.chatPending.value = undefined // Cancel
    menu.confirmArchive()
    expect(closeChat).not.toHaveBeenCalled()
    expect(navigateTo).not.toHaveBeenCalled()
  })

  it('archives after the confirmation', () => {
    const menu = useChatMenu()
    menu.archiveChat(chat('a', true))
    menu.confirmArchive()
    expect(closeChat).toHaveBeenCalledWith('a')
    expect(navigateTo).toHaveBeenCalledWith('/?agent=x')
    expect(menu.chatPending.value).toBeUndefined()
  })
})
