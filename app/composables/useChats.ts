import type { ChatModel, ChatSummary } from '#shared/types/chat'

let inflight = false
let queued = false
const seenAt = new Map<string, number>() // chat id -> last markSeen time (client clock)
const runningAt = new Map<string, number>() // chat id -> last markRunning time (client clock)

/** Shared chat list (sidebar). Call refresh() after anything that changes titles or order. */
export const useChats = () => {
  const toast = useToast()
  const chats = useState<ChatSummary[]>('chats', () => [])
  const loaded = useState('chats-loaded', () => false)
  const refresh = async () => {
    if (inflight) {
      queued = true
      return
    } // one in flight: run once more after it
    inflight = true
    const startedAt = Date.now()
    try {
      const list = await $fetch<ChatSummary[]>('/api/chats')
      // A markSeen / markRunning after this request started wins over its status (the response may predate it).
      chats.value = list.map((c) =>
        (c.status === 'idle' || c.status === 'done') && (runningAt.get(c.id) ?? 0) >= startedAt
          ? { ...c, status: 'running' }
          : c.status === 'done' && (seenAt.get(c.id) ?? 0) >= startedAt
            ? { ...c, status: 'idle' }
            : c,
      )
      loaded.value = true
    } catch {
      /* keep the stale list */
    } finally {
      inflight = false
      if (queued) {
        queued = false
        void refresh()
      }
    }
  }
  const create = async (text?: string, model?: ChatModel | null, cwd?: string) => {
    const { id } = await $fetch<{ id: string | null }>('/api/chats', {
      method: 'POST',
      body: { text, ...(model ? { model } : {}), ...(cwd ? { cwd } : {}) },
    })
    // null = an extension handled the message: no chat exists, stay on the page.
    if (!id) toast.add({ title: 'Handled by an extension' })
    else void refresh()
    return id
  }
  const remove = async (id: string) => {
    await $fetch(`/api/chats/${id}`, { method: 'DELETE' })
    chats.value = chats.value.filter((c) => c.id !== id)
    dropDraft(`chat:${id}`)
  }
  const moveToWorktree = async (id: string, branch: string) =>
    (await $fetch<{ id: string }>(`/api/chats/${id}/worktree`, { method: 'POST', body: { branch } })).id
  /** `trash`: trash every chat in the worktree (→ `trashed`) instead of moving this one back (→ `id`). */
  const closeWorktree = (id: string, discard = false, trash = false) =>
    $fetch<{ id?: string; trashed?: string[]; branchKept?: string }>(`/api/chats/${id}/worktree`, {
      method: 'DELETE',
      ...(discard || trash ? { query: { ...(trash && { trash: 1 }), ...(discard && { discard: 1 }) } } : {}),
    })
  const editChat = async (id: string, body: { name?: string; icon?: string | null }) => {
    await $fetch(`/api/chats/${id}`, { method: 'PATCH', body })
  }
  const moveTo = async (id: string, cwd: string) =>
    (await $fetch<{ id: string }>(`/api/chats/${id}/move`, { method: 'POST', body: { cwd } })).id
  /** Hides a chat from the sidebar (optimistic). */
  const closeChat = async (id: string) => {
    chats.value = chats.value.map((c) => (c.id === id ? { ...c, active: undefined } : c))
    try {
      await $fetch(`/api/chats/${id}/active`, { method: 'DELETE' })
    } catch (e) {
      await refresh()
      throw e
    }
    await refresh()
  }
  const suggestTitle = (id: string) =>
    $fetch<{ title?: string; icon?: string }>(`/api/chats/${id}/title-suggestion`, { method: 'POST' })
  /** Marks a chat's reply as seen on the server; the list updates optimistically. */
  const markSeen = async (id: string) => {
    seenAt.set(id, Date.now())
    chats.value = chats.value.map((c) => (c.id === id && c.status === 'done' ? { ...c, status: 'idle' } : c))
    await $fetch(`/api/chats/${id}/seen`, { method: 'POST' }).catch(() => {})
  }
  /** Optimistic: the open chat started running (live SSE), before the next poll says so. */
  const markRunning = (id: string) => {
    runningAt.set(id, Date.now())
    chats.value = chats.value.map((c) =>
      c.id === id && c.status !== 'running' && c.status !== 'blocked' ? { ...c, status: 'running' } : c,
    )
  }
  /** Optimistic: `ids` = a group's active chats in the new order; they take the same slots in the list. */
  const reorder = async (ids: string[]) => {
    const by = new Map(chats.value.map((c) => [c.id, c]))
    const next = [...ids]
    chats.value = chats.value.map((c) => (ids.includes(c.id) ? by.get(next.shift()!)! : c))
    try {
      await $fetch('/api/chats/order', { method: 'PUT', body: { ids } })
    } catch {
      toast.add({ title: 'Could not reorder chats', color: 'error' })
    }
    await refresh()
  }
  return {
    chats,
    loaded,
    refresh,
    create,
    reorder,
    remove,
    moveToWorktree,
    closeWorktree,
    editChat,
    moveTo,
    closeChat,
    suggestTitle,
    markSeen,
    markRunning,
  }
}

/** Runs `fn` now and every `ms` while the tab is visible (or always, with `whileHidden`). Call from setup; stops on unmount. */
export const usePoll = (fn: () => unknown, ms: number, whileHidden = false) => {
  onMounted(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      clearInterval(timer)
      timer = undefined
    }
    const sync = () => {
      stop()
      if (!whileHidden && document.visibilityState !== 'visible') return
      void fn()
      timer = setInterval(fn, ms)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    onBeforeUnmount(() => {
      stop()
      document.removeEventListener('visibilitychange', sync)
    })
  })
}

/** Polls the chat list every 4 s, also while the tab is hidden (the done chime). Call once (the layout). */
export const useChatsPolling = () => usePoll(useChats().refresh, 4000, true)
