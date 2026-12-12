<script setup lang="ts">
import { decodeDraft, dismissBody } from '#shared/utils/questionnaire'
import type { ChatDetail, ChatMessage, ChatModel, SubagentView } from '#shared/types/chat'

const route = useRoute()
const id = computed(() => String(route.params.id))
const { chats, refresh, markSeen, closeChat } = useChats()
const toast = useToast()
const track = useTrack()

const {
  data: chat,
  error: loadError,
  status: loadStatus,
} = await useAsyncData(
  () => `chat-${id.value}`,
  () => $fetch<ChatDetail>(`/api/chats/${id.value}`),
  { watch: [id] },
)
const notFound = computed(() => (loadError.value as { statusCode?: number } | undefined)?.statusCode === 404)
const found = computed(() => !!chat.value)
const title = computed(
  () =>
    chats.value.find((c) => c.id === id.value)?.title || chat.value?.title || (notFound.value ? 'Not found' : 'Chat'),
)
const chatIcon = computed(() => `i-lucide-${chats.value.find((c) => c.id === id.value)?.icon ?? 'message-square'}`)
useHead(() => ({ title: found.value ? `${title.value} · piano` : 'piano' }))

const { messages, live, queued, alive, loaded, connection, reconnect, loadingOlder, loadOlder } = useChatStream(
  id,
  found,
  (n) => toast.add({ title: n.message, color: n.color }),
)
const { guard } = useTrust()
provide(
  'fileCwd',
  computed(() => chat.value?.cwd),
)

// --- optimistic user messages; dropped when the real entry (newer seq, same text) arrives
interface Pending {
  requestId: string
  text: string
  baseSeq: number
  queued: boolean
}
const pending = ref<Pending[]>([])
const lastSeq = () => messages.value.at(-1)?.seq ?? -1
const open = computed(() =>
  pending.value.filter(
    (p) =>
      !messages.value.some(
        (m) => m.role === 'user' && m.seq > p.baseSeq && m.parts.some((x) => x.type === 'text' && x.text === p.text),
      ),
  ),
)

type Row = {
  id: string
  role: 'user' | 'assistant'
  parts: ChatMessage['parts']
  createdAt?: number
  error?: string
  live?: boolean
  queued?: boolean
  qIndex?: number
  moved?: boolean
}
// Dequeued bubbles stay a moment, showing "Moved to composer", before they go.
const held = ref<Row[]>([])
const rows = computed<Row[]>(() => {
  const merged = mergeLiveTools(messages.value, live.value.tools)
  const out: Row[] = merged.messages.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts,
    createdAt: m.createdAt,
    error: m.error,
  }))
  const user = (p: { requestId?: string; text: string }, i: number, q: boolean, qIndex?: number): Row => ({
    id: `opt-${p.requestId ?? `q${i}`}`,
    role: 'user',
    parts: [{ type: 'text', text: p.text }],
    queued: q,
    qIndex,
  })
  open.value.filter((p) => !p.queued).forEach((p, i) => out.push(user(p, i, false)))
  const l = live.value
  if (l.status === 'running' || l.text || l.thinking || merged.rest.length) {
    const parts: ChatMessage['parts'] = []
    if (l.thinking) parts.push({ type: 'reasoning', text: l.thinking })
    parts.push(...merged.rest)
    if (l.text) parts.push({ type: 'text', text: l.text })
    out.push({ id: 'live', role: 'assistant', parts, live: true })
  }
  // Steer messages waiting for the next turn, in server order (qIndex); ours keep their requestId key.
  // Ours the server hasn't reported yet go last, without qIndex.
  const mine = open.value.filter((p) => p.queued)
  const used = new Set<Pending>()
  const server = queued.value ?? []
  server.forEach((t, i) => {
    const p = mine.find((x) => !used.has(x) && x.text === t)
    if (p) used.add(p)
    out.push(user(p ?? { text: t }, i, true, i))
  })
  mine.filter((p) => !used.has(p)).forEach((p, i) => out.push(user(p, i + server.length, true)))
  out.push(...held.value)
  return out
})
const liveIds = computed(() => new Set(live.value.tools?.map((t) => t.id)))
const rowById = computed(() => new Map(rows.value.map((r) => [r.id, r])))
// Tools that may still be running: all of the live row, plus live-state ones while a run is active.
const runningIds = computed(
  () =>
    new Set([
      ...(rowById.value.get('live')?.parts ?? []).flatMap((p) => (p.type === 'tool' ? [p.id] : [])),
      ...(live.value.status === 'running' ? liveIds.value : []),
    ]),
)

const running = computed(
  () => live.value.status === 'running' || (open.value.some((p) => !p.queued) && live.value.status !== 'error'),
)
const chatStatus = computed(() =>
  !running.value ? 'ready' : live.value.text || live.value.thinking ? 'streaming' : 'submitted',
)

// Title and order change after a turn: refresh the sidebar and the header once a run ends.
watch(
  () => live.value.status,
  async (s, prev) => {
    if (prev === 'running' && s !== 'running') {
      void refresh()
      forgetMissing()
      const d = await $fetch<ChatDetail>(`/api/chats/${id.value}`).catch(() => undefined)
      if (d) chat.value = d
    }
  },
)

const conn = useChatConn()
watch(
  [connection, chatStatus, alive],
  () => {
    conn.value =
      connection.value !== 'open' || chatStatus.value === 'submitted' ? 'connecting' : alive.value ? 'ready' : 'idle'
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  conn.value = null
})

// --- tool calls: subagent details are cached so they survive the live state ending
const agentCache = new Map<string, SubagentView[]>()
watch(
  () => live.value.tools,
  (ts) => {
    for (const t of ts ?? []) if (t.agents) agentCache.set(t.id, t.agents)
  },
  { deep: true, immediate: true },
)
const thinking = computed(() => !!live.value.thinking && !live.value.text && !live.value.tools?.length)
watch(id, () => {
  toolId.value = undefined
  agentCache.clear()
})
type Tool = Extract<ChatMessage['parts'][number], { type: 'tool' }>
const toolId = ref<string>()
const withAgents = (t: Tool) => (t.agents ? t : { ...t, agents: agentCache.get(t.id) })
const allTools = computed(() =>
  rows.value.flatMap((r) => r.parts.filter((p): p is Tool => p.type === 'tool')).map(withAgents),
)

const textOf = (m: ChatMessage) => m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n')
const stamp = (t: number) => {
  const d = new Date(t)
  return { datetime: d.toISOString(), title: d.toLocaleString() }
}
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const lastTextIndex = (id: string) =>
  rowById.value.get(id)?.parts.findLastIndex((p) => p.type === 'text' && p.text.trim()) ?? -1
const copiedId = ref<string>()
let copiedTimer: ReturnType<typeof setTimeout> | undefined
const copyMessage = (id: string) => {
  track('message.copy')
  navigator.clipboard.writeText(messageText(rowById.value.get(id) ?? { role: '', parts: [] })).then(
    () => {
      clearTimeout(copiedTimer)
      copiedId.value = id
      copiedTimer = setTimeout(() => {
        if (copiedId.value === id) copiedId.value = undefined
      }, 2000)
    },
    () => toast.add({ title: 'Could not copy the message', color: 'error' }),
  )
}
const history = computed(() =>
  promptHistory([
    ...(chat.value?.prompts ?? []).toReversed(),
    ...messages.value.filter((m) => m.role === 'user').map(textOf),
    ...open.value.map((p) => p.text),
  ]),
)
const input = useDraft(() => `chat:${id.value}`)
const send = async () => {
  const text = normalizeMessage(input.value)
  if (!text) return
  if (connection.value !== 'open') reconnect()
  pending.value.push({ requestId: crypto.randomUUID(), text, baseSeq: lastSeq(), queued: running.value })
  const p = pending.value.at(-1)! // the reactive proxy: setting `queued` on the raw object wouldn't update the UI
  input.value = ''
  if (p.queued) stick()
  else {
    // Keep our message in view while the reply fits; the composable follows the bottom once it doesn't.
    await nextTick()
    anchor(Array.from(content.value?.querySelectorAll<HTMLElement>('[data-role=user]') ?? []).at(-1) ?? null)
  }
  try {
    const r = await guard(() =>
      $fetch<{ disposition?: string }>(`/api/chats/${id.value}/messages`, {
        method: 'POST',
        body: { text, requestId: p.requestId },
      }),
    )
    if (r?.disposition === 'queued') p.queued = true
    if (r?.disposition === 'handled') pending.value = pending.value.filter((x) => x !== p)
    // The message is the reply: close open questionnaire cards (answers picked so far go back as partial).
    for (const d of live.value.dialogs.filter((x) => x.questionnaire))
      void answer(
        d.requestId,
        dismissBody(
          d.questionnaire!.questions,
          decodeDraft(readDraft(`questionnaire:${d.requestId}`), d.questionnaire!.questions),
        ),
      )
  } catch (e) {
    pending.value = pending.value.filter((x) => x !== p)
    input.value = text
    const m = apiError(e, 'Message not sent. Try again.')
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  }
}
// Like pi's Esc: queued texts come back into the composer.
const stop = async () => {
  try {
    const r = await $fetch<{ cleared: string[]; killed?: true }>(`/api/chats/${id.value}/abort`, { method: 'POST' })
    if (r.killed) toast.add({ title: "pi didn't respond to Stop; piano ended its process.", color: 'warning' })
    const texts = r.cleared.filter(Boolean)
    pending.value = pending.value.filter((p) => !p.queued)
    if (texts.length) input.value = [...texts, input.value].filter(Boolean).join('\n\n')
  } catch (e) {
    toast.add({ title: apiError(e, 'Could not stop the run.').message, color: 'error' })
  }
}
// ⌥↑ / bubble button: queued texts come back into the composer (all, or just `pick` from bubble `rowId`).
const restoring = ref(false)
const restoringId = ref<string>()
let heldN = 0
const restore = async (pick?: { index: number; text: string }, rowId?: string) => {
  if (restoring.value) return
  restoring.value = true
  restoringId.value = rowId
  try {
    const { cleared } = await $fetch<{ cleared: string[] }>(`/api/chats/${id.value}/dequeue`, {
      method: 'POST',
      body: pick,
    })
    if (!cleared.length)
      return void toast.add({ title: pick ? 'Message already sent' : 'No queued messages to restore' })
    const row = rowId ? rows.value.find((r) => r.id === rowId) : undefined
    if (row) {
      const hid = `moved-${heldN++}`
      held.value.push({ ...row, id: hid, queued: true, qIndex: undefined, moved: true })
      setTimeout(() => {
        held.value = held.value.filter((r) => r.id !== hid)
      }, 1500)
    }
    pending.value = dropCleared(pending.value, cleared)
    input.value = [...cleared, input.value].filter((t) => t.trim()).join('\n\n')
    const n = cleared.length
    if (!row) toast.add({ title: `Restored ${n} queued message${n === 1 ? '' : 's'} to editor` })
  } catch (e) {
    toast.add({ title: apiError(e, 'Could not restore queued messages.').message, color: 'error' })
  } finally {
    restoring.value = false
    restoringId.value = undefined
  }
}
watch(id, () => {
  pending.value = []
})
// `/new` in the composer: a new chat in the same place, like the sidebar's new-chat.
const newChat = () => {
  const c = chats.value.find((x) => x.id === id.value)
  void navigateTo(c ? newChatPath(c) : '/')
}
// Esc stops the run like pi, unless it's closing an open modal/popover or cancelling IME composition.
const onEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && running.value && !blockingLayer()) {
    track('key.stop')
    void stop()
  }
}
// Ctrl+D archives (closes) the chat; like pi, only when the composer is empty, else it stays forward-delete.
// Capture phase: the editor's own Ctrl-d (forward-delete) consumes the key even when empty.
const onCtrlD = (e: KeyboardEvent) => {
  if (
    e.key !== 'd' ||
    !e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.shiftKey ||
    e.defaultPrevented ||
    e.isComposing ||
    input.value ||
    blockingLayer()
  )
    return
  const c = chats.value.find((x) => x.id === id.value)
  if (!c?.active) return
  e.preventDefault()
  e.stopPropagation()
  track('key.close-chat')
  closeChat(c.id).catch((err) =>
    toast.add({ title: apiError(err, 'Could not close the chat.').message, color: 'error' }),
  )
  void navigateTo(newChatPath(c))
}
onMounted(() => {
  window.addEventListener('keydown', onEsc)
  window.addEventListener('keydown', onCtrlD, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onEsc)
  window.removeEventListener('keydown', onCtrlD, true)
})

// --- extension dialog
const answering = reactive(new Set<string>())
const answer = async (requestId: string, body: { value?: string; confirmed?: boolean; cancelled?: true }) => {
  if (answering.has(requestId)) return
  if (body.confirmed && live.value.dialogs.find((d) => d.requestId === requestId)?.sendChat)
    track('dialog.send-chat-accept')
  answering.add(requestId)
  try {
    await guard(() =>
      $fetch<{ ok: true }>(`/api/chats/${id.value}/ui`, { method: 'POST', body: { requestId, ...body } }),
    )
    dropDraft(`questionnaire:${requestId}`)
  } catch (e) {
    if (!(e as { cancelled?: boolean })?.cancelled)
      toast.add({ title: apiError(e, 'Could not send the answer.').message, color: 'error' })
  } finally {
    answering.delete(requestId)
  }
}
const widgetsAt = (placement: 'aboveEditor' | 'belowEditor') =>
  Object.entries(live.value.widgets ?? {})
    .filter(([, w]) => w.placement === placement)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
const statusLine = computed(() =>
  Object.entries(live.value.statuses ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => v)
    .join(' · '),
)

// --- load older when the top sentinel scrolls into view, keeping the viewport where it was
const top = useTemplateRef<HTMLElement>('top')
const content = useTemplateRef<HTMLElement>('content')
const { stuck, below, above, stick, anchor, hold, toPrevious } = useStickToBottom(content, id)
provide('piano:holdScroll', hold)
const older = async () => {
  const sc = scrollParent(top.value)
  if (stuck.value && sc && sc.scrollHeight > sc.clientHeight) return
  const before = sc?.scrollHeight ?? 0
  await loadOlder()
  await nextTick()
  if (sc && !stuck.value) sc.scrollTop += sc.scrollHeight - before
}
onMounted(() => {
  const io = new IntersectionObserver(([e]) => {
    if (e?.isIntersecting) void older()
  })
  watch(
    top,
    (el, _, onCleanup) => {
      if (el) {
        io.observe(el)
        onCleanup(() => io.unobserve(el))
      }
    },
    { immediate: true },
  )
  onBeforeUnmount(() => io.disconnect())
})

// --- model picker: seeded from the chat, PATCH on change, rolled back on error
const modelState = ref<ChatModel | null>(null)
watch(
  () => chat.value?.model ?? null,
  (m) => {
    modelState.value = m
  },
  { immediate: true },
)
const { models, defaultModel, load: loadModels } = useModels()
onMounted(loadModels)
const usage = computed(() => {
  const m = modelState.value ?? defaultModel.value
  const win = m
    ? models.value.find((o) => o.provider === m.provider && o.modelId === m.modelId)?.contextWindow
    : undefined
  return contextLabel(chat.value?.context.tokens ?? null, win, chat.value?.context.autoCompact ?? false)
})
const model = computed({
  get: () => modelState.value,
  async set(next) {
    if (!next) return
    const prev = modelState.value
    modelState.value = next
    track('chat.model-change')
    try {
      const saved = await $fetch<ChatModel>(`/api/chats/${id.value}`, { method: 'PATCH', body: next })
      if (modelState.value === next && saved) modelState.value = saved // a newer pick wins
    } catch (e) {
      if (modelState.value === next) modelState.value = prev
      toast.add({ title: apiError(e, 'Could not change the model.').message, color: 'error' })
    }
  },
})

// --- mark the reply as seen: on open, when the open chat turns 'done' in a visible tab, when the tab becomes visible
const seen = () => {
  if (found.value && document.visibilityState === 'visible') void markSeen(id.value)
}
onMounted(() => {
  document.addEventListener('visibilitychange', seen)
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', seen))
})
watch([id, found], seen, { immediate: import.meta.client })
// A reply finishing while the tab is visible (seen in the polled list) counts as read.
watch(
  () => chats.value.find((c) => c.id === id.value)?.status,
  (s) => {
    if (s === 'done') seen()
  },
)
</script>

<template>
  <div class="flex min-w-0 flex-1">
    <UDashboardPanel class="scroll-shadow" :ui="{ body: 'p-0 sm:p-0 gap-0' }">
      <template #header>
        <UDashboardNavbar :title="title" :toggle="{ color: 'neutral', variant: 'ghost' }">
          <template #leading>
            <UIcon :name="chatIcon" class="size-5 shrink-0 text-toned" aria-hidden="true" />
          </template>
          <template v-if="found" #right>
            <UTooltip :text="`Context usage ${usage.text}`">
              <span
                class="flex items-center gap-1 px-2 text-muted"
                role="group"
                :aria-label="`Context usage ${usage.text}`"
              >
                <UIcon name="i-lucide-book-open-text" class="size-5 shrink-0" aria-hidden="true" />
                <span class="flex min-w-28 flex-col items-center gap-0.5">
                  <span
                    :class="[
                      'whitespace-nowrap text-xs tabular-nums',
                      usage.color === 'error'
                        ? 'text-error'
                        : usage.color === 'warning'
                          ? 'text-warning'
                          : 'text-muted',
                    ]"
                    >{{ usage.text }}</span
                  >
                  <UProgress
                    v-if="usage.pct !== undefined"
                    class="w-full"
                    size="xs"
                    :model-value="usage.pct"
                    :color="usage.color ?? 'primary'"
                    :ui="{ base: 'bg-accented' }"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </UTooltip>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div v-if="!found" class="grid flex-1 place-items-center p-6 text-center">
          <div v-if="notFound" class="space-y-3">
            <UIcon name="i-lucide-message-square-x" class="size-8 text-muted" />
            <h1 class="text-lg font-semibold">Chat not found</h1>
            <p class="text-sm text-muted">It may have been deleted.</p>
            <UButton to="/" label="Back home" icon="i-lucide-house" />
          </div>
          <div v-else-if="loadStatus === 'error'" class="space-y-3">
            <p class="text-sm text-muted">Could not load this chat.</p>
            <UButton label="Try again" color="neutral" variant="soft" @click="refreshNuxtData(`chat-${id}`)" />
          </div>
        </div>
        <UContainer v-else class="w-full flex-1 py-4">
          <div v-if="above" class="sticky top-2 z-10 flex h-0 items-start justify-center">
            <UButton
              class="rounded-full shadow-xl shadow-black/10 dark:shadow-black/50"
              icon="i-lucide-arrow-up"
              color="neutral"
              variant="soft"
              aria-label="Jump to previous prompt"
              @click="
                toPrevious();
                track('chat.jump-previous')
              "
            />
          </div>
          <div ref="content">
            <div ref="top" class="h-px" aria-hidden="true" />
            <p v-if="loadingOlder" class="pb-2 text-center text-xs text-muted">Loading earlier messages…</p>
            <UChatMessages
              :messages="rows"
              :status="chatStatus"
              :user="{ variant: 'soft', ui: { actions: 'gap-1' } }"
              :assistant="{ variant: 'naked' }"
              :should-auto-scroll="false"
              :should-scroll-to-bottom="false"
              :auto-scroll="false"
              :ui="{
                root: 'px-0 [&>article:has([data-slot=indicator])]:hidden [&>article]:last-of-type:min-h-0 [&>[data-role=assistant]+[data-role=user]]:mt-5 [&>[data-role=assistant]+[data-role=assistant]]:mt-1',
              }"
            >
              <template #content="{ message }">
                <template v-for="(part, i) in rowById.get(message.id)?.parts ?? []" :key="i">
                  <div
                    v-if="part.type === 'reasoning'"
                    class="text-xs/5 italic text-dimmed [&_*]:text-xs/5! [&_*]:text-dimmed! [&_code]:text-[0.875em]! [&_p:not(:first-child)]:mt-2!"
                  >
                    <ChatText :text="part.text" :streaming="!!rowById.get(message.id)?.live && thinking" />
                  </div>
                  <ChatToolCall
                    v-else-if="part.type === 'tool'"
                    class="bg-(--ui-bg-base)"
                    :tool="withAgents(part)"
                    :running="runningIds.has(part.id)"
                    @open="
                      toolId = part.id;
                      track('tool-modal.open-chat')
                    "
                  />
                  <p v-else-if="part.type === 'note'" class="whitespace-pre-wrap break-words text-sm italic text-muted">
                    {{ part.text }}
                  </p>
                  <template v-else-if="part.type === 'text' && message.role === 'user'">
                    <template v-for="u in [userView(part.text)]" :key="0">
                      <p v-if="u.from" class="mb-1 flex items-center gap-1 text-xs text-muted">
                        from <ChatRef :id="u.from.id" /> · {{ u.from.place }}
                      </p>
                      <ChatText v-if="u.text" :text="hardBreaks(u.text)" :streaming="false" />
                    </template>
                  </template>
                  <template v-else-if="part.type === 'text'">
                    <ChatText :text="part.text" :streaming="!!rowById.get(message.id)?.live" />
                    <!-- After the last text part, not below trailing tools: copy only covers text. -->
                    <div v-if="i === lastTextIndex(message.id)" class="flex gap-1">
                      <time
                        v-if="rowById.get(message.id)?.createdAt"
                        class="self-center text-xs text-muted tabular-nums"
                        v-bind="stamp(rowById.get(message.id)!.createdAt!)"
                        >{{ hhmm(rowById.get(message.id)!.createdAt!) }}</time
                      >
                      <UTooltip text="Copy message">
                        <UButton
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          aria-label="Copy message"
                          :icon="copiedId === message.id ? 'i-lucide-copy-check' : 'i-lucide-copy'"
                          @click="copyMessage(message.id)"
                        />
                      </UTooltip>
                    </div>
                  </template>
                </template>
                <div
                  v-if="rowById.get(message.id)?.queued"
                  class="mt-1 flex items-center gap-1 text-xs text-muted transition-opacity duration-500"
                  :class="rowById.get(message.id)?.moved && 'opacity-60'"
                >
                  <template v-if="rowById.get(message.id)?.moved">
                    <UIcon name="i-lucide-check" class="size-3.5" />
                    <span>Moved to composer</span>
                  </template>
                  <template v-else>
                    <span>Queued for the next turn</span>
                    <UButton
                      icon="i-lucide-undo-2"
                      size="xs"
                      color="neutral"
                      variant="link"
                      title="Move back to composer (⌥↑ restores all)"
                      aria-label="Move this queued message back to the composer"
                      :loading="restoringId === message.id"
                      :disabled="restoring || rowById.get(message.id)?.qIndex === undefined"
                      @click="
                        track('message.undo');
                        restore(
                          {
                            index: rowById.get(message.id)!.qIndex!,
                            text: textOf({ parts: rowById.get(message.id)!.parts } as ChatMessage),
                          },
                          message.id,
                        )
                      "
                    />
                  </template>
                </div>
                <p v-if="rowById.get(message.id)?.error" class="mt-2 text-sm text-error" role="alert">
                  {{ rowById.get(message.id)?.error }}
                </p>
              </template>
              <template #actions="{ message }">
                <UTooltip
                  v-if="message.role === 'user' && messageText(rowById.get(message.id) ?? { role: '', parts: [] })"
                  text="Copy message"
                >
                  <UButton
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    aria-label="Copy message"
                    :icon="copiedId === message.id ? 'i-lucide-copy-check' : 'i-lucide-copy'"
                    @click="copyMessage(message.id)"
                  />
                </UTooltip>
                <time
                  v-if="message.role === 'user' && rowById.get(message.id)?.createdAt"
                  class="text-xs text-muted tabular-nums"
                  v-bind="stamp(rowById.get(message.id)!.createdAt!)"
                  >{{ hhmm(rowById.get(message.id)!.createdAt!) }}</time
                >
              </template>
            </UChatMessages>
            <p v-if="live.status === 'error' && live.error" class="mt-2 text-sm text-error" role="alert">
              {{ live.error }}
            </p>
          </div>
        </UContainer>
      </template>

      <template v-if="found" #footer>
        <div class="relative bg-(--ui-bg-panel) [--ui-bg-field:var(--ui-bg-base)]">
          <UButton
            v-if="!stuck && below"
            class="absolute -top-12 left-1/2 -translate-x-1/2 rounded-full shadow-xl shadow-black/10 dark:shadow-black/50"
            icon="i-lucide-arrow-down"
            color="neutral"
            variant="soft"
            aria-label="Jump to latest"
            @click="
              stick(true);
              track('chat.jump-latest')
            "
          />
          <UContainer class="w-full space-y-2 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
            <pre
              v-for="[key, w] in widgetsAt('aboveEditor')"
              :key="key"
              class="font-mono text-xs text-muted whitespace-pre overflow-x-auto"
              >{{ w.lines.join('\n') }}</pre>
            <ChatDialogCard
              v-for="(d, i) in live.dialogs"
              :key="d.requestId"
              :dialog="d"
              :first="i === 0"
              :busy="answering.has(d.requestId)"
              @answer="answer(d.requestId, $event)"
            />
            <ChatComposer
              v-model="input"
              :history="history"
              v-model:model="model"
              :status="chatStatus"
              dequeue
              @submit="send"
              @command="newChat"
              @stop="stop"
              @dequeue="
                track('key.restore-all');
                restore()
              "
            />
            <pre
              v-for="[key, w] in widgetsAt('belowEditor')"
              :key="key"
              class="font-mono text-xs text-muted whitespace-pre overflow-x-auto"
              >{{ w.lines.join('\n') }}</pre>
            <p v-if="statusLine" class="text-xs text-muted truncate">{{ statusLine }}</p>
          </UContainer>
        </div>
      </template>
    </UDashboardPanel>
    <ChatToolModal v-model="toolId" :tools="allTools" :nav-ids="allTools.map((t) => t.id)" :running-ids="runningIds" />
    <ChatFileViewer />
  </div>
</template>
