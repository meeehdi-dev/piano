import type { ChatEntriesPage, ChatLive, ChatMessage, ChatUpdate } from '#shared/types/chat'

/** Additive SSE fields the server may send; all optional. */
interface Extras { notify?: unknown; queued?: unknown; owner?: unknown }
export interface Notice { message: string; color: 'info' | 'warning' | 'error' }

const notices = (raw: unknown): Notice[] =>
  (Array.isArray(raw) ? raw : raw ? [raw] : []).flatMap((n): Notice[] => {
    if (typeof n === 'string') return [{ message: n, color: 'info' }]
    const o = n as { message?: unknown; notifyType?: unknown; type?: unknown }
    if (typeof o?.message !== 'string') return []
    const t = o.notifyType ?? o.type
    return [{ message: o.message, color: t === 'error' ? 'error' : t === 'warning' ? 'warning' : 'info' }]
  })

const IDLE: ChatLive = { text: '', tools: [], status: 'idle' }

/** Live view of one chat over SSE. Client only; closes on unmount or when `id` changes. */
export const useChatStream = (id: Ref<string>, enabled: Ref<boolean> = ref(true), onNotify?: (n: Notice) => void) => {
  const messages = ref<ChatMessage[]>([])
  const live = ref<ChatLive>(IDLE)
  const connection = ref<'connecting' | 'open' | 'reconnecting'>('connecting')
  const hasMore = ref(true)
  /** Server-reported owner / queued steer texts; undefined until the server sends them. */
  const owner = ref<'piano' | 'terminal' | null>()
  const queued = ref<string[]>()
  const loadingOlder = ref(false)
  let cursor = 0
  let es: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0

  const merge = (incoming: ChatMessage[]) => {
    const byId = new Map(messages.value.map(m => [m.id, m]))
    for (const m of incoming) byId.set(m.id, m)
    messages.value = [...byId.values()].sort((a, b) => a.seq - b.seq)
  }

  const close = () => { clearTimeout(timer); es?.close(); es = undefined }

  const open = () => {
    close()
    const chatId = id.value
    const source = es = new EventSource(`/api/chats/${chatId}/stream${cursor ? `?since=${cursor}` : ''}`)
    source.onopen = () => { attempt = 0; connection.value = 'open' }
    source.addEventListener('update', (e) => {
      const u = JSON.parse((e as MessageEvent<string>).data) as ChatUpdate
      if (u.reset) { messages.value = []; hasMore.value = true }
      merge(u.messages)
      live.value = u.live
      const x = { ...u.live, ...u } as Extras
      if (x.owner !== undefined) owner.value = x.owner as typeof owner.value
      queued.value = Array.isArray(x.queued) ? x.queued.filter((t): t is string => typeof t === 'string') : undefined
      for (const n of notices(x.notify)) onNotify?.(n)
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

  const loadOlder = async () => {
    const first = messages.value[0]
    if (loadingOlder.value || !hasMore.value || !first) return
    loadingOlder.value = true
    try {
      const page = await $fetch<ChatEntriesPage>(`/api/chats/${id.value}/entries`, { query: { before: first.seq } })
      merge(page.messages)
      hasMore.value = page.hasMore
    } catch { /* retried on next scroll */ } finally { loadingOlder.value = false }
  }

  watch(id, () => {
    messages.value = []; live.value = IDLE; owner.value = undefined; queued.value = undefined; cursor = 0; attempt = 0; hasMore.value = true
    connection.value = 'connecting'
    if (enabled.value) open()
  })
  watch(enabled, (on) => { if (on) open(); else close() })
  onMounted(() => { if (enabled.value) open() })
  onBeforeUnmount(close)

  return { messages, live, owner, queued, connection, hasMore, loadingOlder, loadOlder }
}
