import type { ChatModel, ChatSummary } from '#shared/types/chat'

let inflight = false
let queued = false
const seenAt = new Map<string, number>() // chat id -> last markSeen time (client clock)
const activating = new Map<string, Promise<unknown>>() // chat id -> in-flight activate (closeChat waits, so a PUT never lands after its DELETE)
const liveAt = new Map<string, { status: 'running' | 'blocked'; at: number }>() // chat id -> last markLive (client clock)
const terminalAt = new Map<string, { running: boolean; at: number }>() // chat id -> last markTerminal (client clock)

let folderReads = 0 // bumped by each read and each local mark: only the newest answer counts

/** Folders that have a shell (the new chat page's terminal). */
export const useTerminalFolders = () => {
  const folders = useState<string[]>('terminal-folders', () => [])
  const refresh = async () => {
    const n = ++folderReads
    try {
      const list = await $fetch<string[]>('/api/terminals')
      if (n === folderReads) folders.value = list
    } catch {
      /* keep the stale list */
    }
  }
  /** Optimistic: the shell of `cwd` started, ended or moved to a chat; the list is loaded again. */
  const mark = (cwd: string, running: boolean) => {
    folderReads++
    const rest = folders.value.filter((f) => f !== cwd)
    folders.value = running ? [...rest, cwd] : rest
    void refresh()
  }
  return { folders, refresh, mark }
}

/** Shared chat list (sidebar). Call refresh() after anything that changes titles or order. */
export const useChats = () => {
  const toast = useToast()
  const chats = useState<ChatSummary[]>('chats', () => [])
  const loaded = useState('chats-loaded', () => false)
  const listedAt = useState('chats-listed-at', () => 0) // start time of the request behind `chats`
  const takenShell = useState<string | undefined>('taken-shell') // chat that just took a folder shell; its page reads it once
  const terminalFolders = useTerminalFolders()
  const refresh = async () => {
    if (inflight) {
      queued = true
      return
    } // one in flight: run once more after it
    inflight = true
    const startedAt = Date.now()
    try {
      const list = await $fetch<ChatSummary[]>('/api/chats')
      // A mark made after this request started wins over its row (the response may predate it).
      chats.value = list.map((c) => withMarks(c, startedAt, liveAt.get(c.id), seenAt.get(c.id), terminalAt.get(c.id)))
      loaded.value = true
      listedAt.value = startedAt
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
  /** The new chat takes the shell of its folder, if one runs. */
  const create = async (text?: string, model?: ChatModel | null, cwd?: string) => {
    const { id, terminal } = await $fetch<{ id: string | null; terminal?: true }>('/api/chats', {
      method: 'POST',
      body: { text, ...(model ? { model } : {}), ...(cwd ? { cwd } : {}), terminal: true },
    })
    if (id && terminal) {
      takenShell.value = id
      markTerminal(id, true)
      if (cwd) terminalFolders.mark(cwd, false)
    }
    // null = an extension handled the message: no chat exists, stay on the page.
    if (!id) toast.add({ title: 'Handled by an extension' })
    else void refresh()
    return id
  }
  /** The chat is gone or archived: its terminal view is not restored. */
  const forgetView = (id: string) => dropDraft(terminalViewKey(id))
  const remove = async (id: string) => {
    await $fetch(`/api/chats/${id}`, { method: 'DELETE' })
    chats.value = chats.value.filter((c) => c.id !== id)
    dropDraft(`chat:${id}`)
    forgetView(id)
  }
  const moveToWorktree = async (id: string, branch: string) => {
    const r = await $fetch<{ id: string }>(`/api/chats/${id}/worktree`, { method: 'POST', body: { branch } })
    forgetView(id)
    return r.id
  }
  /** `trash`: trash every chat in the worktree (→ `trashed`) instead of moving this one back (→ `id`). */
  const closeWorktree = async (id: string, discard = false, trash = false) => {
    const r = await $fetch<{ id?: string; trashed?: string[]; branchKept?: string }>(`/api/chats/${id}/worktree`, {
      method: 'DELETE',
      ...(discard || trash ? { query: { ...(trash && { trash: 1 }), ...(discard && { discard: 1 }) } } : {}),
    })
    if (r.id) forgetView(id)
    r.trashed?.forEach(forgetView)
    return r
  }
  /** Closes a live worktree that has no chats. */
  const closeWorktreeAt = (cwd: string, discard = false) =>
    $fetch<{ branchKept?: string }>('/api/worktrees', {
      method: 'DELETE',
      query: { cwd, discard: discard ? '1' : undefined },
    })
  const editChat = async (id: string, body: { name?: string; icon?: string | null }) => {
    await $fetch(`/api/chats/${id}`, { method: 'PATCH', body })
  }
  const moveTo = async (id: string, cwd: string) => {
    const r = await $fetch<{ id: string }>(`/api/chats/${id}/move`, { method: 'POST', body: { cwd } })
    forgetView(id)
    return r.id
  }
  /** Puts an opened chat on the sidebar's active list (optimistic; a failure is fixed by the refresh). */
  const activate = (id: string) => {
    if (!chats.value.find((c) => c.id === id)?.active)
      chats.value = chats.value.map((c) => (c.id === id ? { ...c, active: true } : c))
    const p = $fetch(`/api/chats/${id}/active`, { method: 'PUT' })
      .catch(() => {})
      .then(refresh)
      .finally(() => {
        if (activating.get(id) === p) activating.delete(id)
      })
    activating.set(id, p)
    return p
  }
  /** The in-flight activate of a chat, if any. Never rejects. */
  const activation = (id: string) => activating.get(id)
  /** Hides a chat from the sidebar (optimistic). */
  const closeChat = async (id: string) => {
    forgetView(id)
    await activating.get(id)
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
  /** Optimistic: the open chat is running/blocked (live SSE), before the next poll says so. */
  const markLive = (id: string, status: 'running' | 'blocked') => {
    liveAt.set(id, { status, at: Date.now() })
    chats.value = chats.value.map((c) => (c.id === id ? { ...c, status } : c))
  }
  /** Optimistic: the open terminal saw its shell start or end; the list is loaded again. */
  const markTerminal = (id: string, running: boolean) => {
    terminalAt.set(id, { running, at: Date.now() })
    chats.value = chats.value.map((c) => (c.id === id ? { ...c, terminal: running || undefined } : c))
    void refresh()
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
    listedAt,
    refresh,
    create,
    reorder,
    remove,
    moveToWorktree,
    closeWorktree,
    closeWorktreeAt,
    editChat,
    moveTo,
    activate,
    activation,
    closeChat,
    suggestTitle,
    markSeen,
    markLive,
    markTerminal,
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
