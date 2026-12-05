import type { ChatSummary } from '#shared/types/chat'

/** Shared chat list (sidebar). Call refresh() after anything that changes titles or order. */
export const useChats = () => {
  const chats = useState<ChatSummary[]>('chats', () => [])
  const loaded = useState('chats-loaded', () => false)
  const refresh = async () => {
    try { chats.value = await $fetch<ChatSummary[]>('/api/chats'); loaded.value = true } catch { /* keep the stale list */ }
  }
  const create = async (text?: string) => {
    const { id } = await $fetch<{ id: string }>('/api/chats', { method: 'POST', body: { text } })
    void refresh()
    return id
  }
  const remove = async (id: string) => {
    await $fetch(`/api/chats/${id}`, { method: 'DELETE' })
    chats.value = chats.value.filter(c => c.id !== id)
  }
  return { chats, loaded, refresh, create, remove }
}
