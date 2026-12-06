import type { ChatModel, ChatSummary } from '#shared/types/chat'

/** Shared chat list (sidebar). Call refresh() after anything that changes titles or order. */
export const useChats = () => {
  const chats = useState<ChatSummary[]>('chats', () => [])
  const loaded = useState('chats-loaded', () => false)
  const refresh = async () => {
    try { chats.value = await $fetch<ChatSummary[]>('/api/chats'); loaded.value = true } catch { /* keep the stale list */ }
  }
  const create = async (text?: string, model?: ChatModel | null) => {
    const { id } = await $fetch<{ id: string }>('/api/chats', { method: 'POST', body: { text, ...(model ? { model } : {}) } })
    void refresh()
    return id
  }
  const remove = async (id: string) => {
    await $fetch(`/api/chats/${id}`, { method: 'DELETE' })
    chats.value = chats.value.filter(c => c.id !== id)
  }
  /** Marks a chat's reply as seen on the server; the list updates optimistically. */
  const markSeen = async (id: string) => {
    chats.value = chats.value.map(c => c.id === id && c.status === 'done' ? { ...c, status: 'idle' } : c)
    await $fetch(`/api/chats/${id}/seen`, { method: 'POST' }).catch(() => {})
  }
  return { chats, loaded, refresh, create, remove, markSeen }
}

/** Polls the chat list every 4 s while the tab is visible. Call once (the layout); stops on unmount. */
export const useChatsPolling = () => {
  const { refresh } = useChats()
  onMounted(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => { clearInterval(timer); timer = undefined }
    const sync = () => {
      stop()
      if (document.visibilityState !== 'visible') return
      void refresh()
      timer = setInterval(refresh, 4000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    onBeforeUnmount(() => { stop(); document.removeEventListener('visibilitychange', sync) })
  })
}
