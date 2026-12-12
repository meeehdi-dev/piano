import type { ChatEntriesPage, ChatLive, ChatMessage, ChatUpdate } from '#shared/types/chat'

export interface Notice {
  message: string
  color: 'info' | 'warning' | 'error'
}

const IDLE: ChatLive = { text: '', tools: [], status: 'idle', dialogs: [], statuses: {}, widgets: {} }

/** Live view of one chat over SSE. Client only; closes on unmount or when `id` changes. */
export const useChatStream = (id: Ref<string>, enabled: Ref<boolean> = ref(true), onNotify?: (n: Notice) => void) => {
  const messages = ref<ChatMessage[]>([])
  const live = ref<ChatLive>(IDLE)
  const connection = ref<'connecting' | 'open' | 'reconnecting'>('connecting')
  const hasMore = ref(true)
  /** Server-reported queued steer texts; undefined until the server sends them. */
  const queued = ref<string[]>()
  const loadingOlder = ref(false)
  /** pi process is running for this chat (latest frame). */
  const alive = ref(false)
  /** First `update` frame received for the current chat. */
  const loaded = ref(false)
  let cursor = 0
  let es: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0

  const merge = (incoming: ChatMessage[]) => {
    const byId = new Map(messages.value.map((m) => [m.id, m]))
    for (const m of incoming) byId.set(m.id, m)
    messages.value = [...byId.values()].sort((a, b) => a.seq - b.seq)
  }

  const close = () => {
    clearTimeout(timer)
    es?.close()
    es = undefined
  }

  const open = () => {
    close()
    const chatId = id.value
    const source = (es = new EventSource(`/api/chats/${chatId}/stream${cursor ? `?since=${cursor}` : ''}`))
    source.onopen = () => {
      attempt = 0
      connection.value = 'open'
    }
    source.addEventListener('update', (e) => {
      const u = JSON.parse((e as MessageEvent<string>).data) as ChatUpdate
      if (u.reset) {
        messages.value = []
        hasMore.value = true
      }
      merge(u.messages)
      live.value = u.live
      alive.value = !!u.alive
      loaded.value = true
      queued.value = u.queued
      for (const n of u.notify ?? [])
        onNotify?.({ message: n.message, color: n.notifyType === 'error' ? 'error' : n.notifyType })
      cursor = Math.max(cursor, u.cursor)
    })
    // Native retry would reuse the stale `since`; reconnect ourselves with the latest cursor.
    const retry = () => {
      if (es !== source) return
      source.close()
      connection.value = 'reconnecting'
      timer = setTimeout(open, Math.min(1000 * 2 ** attempt++, 10000))
    }
    source.addEventListener('error', retry) // also covers the server's `event: error`
  }

  /** Drop the backoff and reconnect now. */
  const reconnect = () => {
    attempt = 0
    if (enabled.value) open()
  }

  const loadOlder = async () => {
    const first = messages.value[0]
    if (loadingOlder.value || !hasMore.value || !first) return
    loadingOlder.value = true
    try {
      const page = await $fetch<ChatEntriesPage>(`/api/chats/${id.value}/entries`, { query: { before: first.seq } })
      merge(page.messages)
      hasMore.value = page.hasMore
    } catch {
      /* retried on next scroll */
    } finally {
      loadingOlder.value = false
    }
  }

  watch(id, () => {
    messages.value = []
    live.value = IDLE
    alive.value = false
    loaded.value = false
    queued.value = undefined
    cursor = 0
    attempt = 0
    hasMore.value = true
    connection.value = 'connecting'
    if (enabled.value) open()
  })
  watch(enabled, (on) => {
    if (on) open()
    else close()
  })
  onMounted(() => {
    if (enabled.value) open()
  })
  onBeforeUnmount(close)

  return { messages, live, queued, alive, loaded, reconnect, connection, hasMore, loadingOlder, loadOlder }
}
