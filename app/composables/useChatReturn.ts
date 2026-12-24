import type { ChatDetail } from '#shared/types/chat'

const KEY = 'piano:open-chat' // sessionStorage, per tab: still there after the page was discarded or reloaded
type Place = { id: string; cwd: string; project?: string; agent?: string }
const readPlace = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Place | null
  } catch {
    return null
  }
}

/** Coming back to a chat that was closed or deleted elsewhere opens the new chat page of its place. */
export const useChatReturn = (id: Ref<string>, chat: Ref<ChatDetail | null | undefined>) => {
  const { chats, listedAt, refresh, activation } = useChats()
  const router = useRouter()
  // A full load of the chat this tab already had open is a return (in-app navigation is not).
  const saved = useNuxtApp().isHydrating ? readPlace() : null
  let place = saved?.id === id.value ? saved : undefined
  let returnId = place?.id // the page does not activate this chat on load
  let since: number | undefined // return time; unset = nothing to check
  /** Returns whether a check was pending. */
  const cancel = () => {
    const pending = since !== undefined
    since = undefined
    returnId = undefined
    return pending
  }
  const isReturning = () => returnId === id.value
  const check = async () => {
    const at = since
    const chatId = id.value
    if (at === undefined || listedAt.value < at) return
    const detail = chat.value?.id === chatId ? chat.value : undefined
    const state = chatListState(chatId, chats.value)
    if (state === 'active') return cancel()
    let to: string
    if (state === 'inactive') {
      // Not loaded yet = not activated yet by this page: a later list decides. A return never activates.
      if (!detail && returnId !== chatId) return
      to = newChatPath(chats.value.find((c) => c.id === chatId)!)
    } else {
      // The list can omit a chat after a server read error: only a 404 means deleted.
      const status = await $fetch(`/api/chats/${chatId}`).then(
        () => 200,
        (e: { statusCode?: number }) => e.statusCode,
      )
      if (status !== 404) return
      to = place?.id === chatId ? newChatPath(place) : '/'
    }
    // Cancelled, or you already left (the old page stays mounted while the next one loads).
    if (since !== at || router.currentRoute.value.params.id !== chatId) return
    cancel()
    void navigateTo(to, { replace: true })
  }
  const start = () => {
    // Lists from before the PUT still show the chat closed: none counts until the activation ended.
    const activating = activation(id.value)
    if (activating) {
      since = Infinity // pending, so a cancel drops it
      void activating.then(() => {
        if (since === Infinity) start() // again: a newer activation may be in flight
      })
      return
    }
    since = Date.now()
    void refresh()
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') start()
  }
  watch(
    chat,
    (c) => {
      if (c?.id !== id.value) return
      place = { id: c.id, cwd: c.cwd, project: c.project?.path, agent: c.agent }
      try {
        sessionStorage.setItem(KEY, JSON.stringify(place))
      } catch {
        /* storage unavailable: a later return is not detected */
      }
    },
    { immediate: true },
  )
  watch(listedAt, check)
  watch(id, cancel)
  onMounted(() => document.addEventListener('visibilitychange', onVisible))
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisible)
    cancel()
    try {
      // Only our own entry: the next chat page may have saved its chat already.
      if (readPlace()?.id === place?.id) sessionStorage.removeItem(KEY)
    } catch {
      /* storage unavailable */
    }
  })
  if (returnId) start()
  return { cancel, isReturning }
}
