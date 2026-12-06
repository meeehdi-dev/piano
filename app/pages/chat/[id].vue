<script setup lang="ts">
import type { ChatDetail, ChatMessage, ChatModel } from '#shared/types/chat'

const route = useRoute()
const id = computed(() => String(route.params.id))
const { chats, refresh, markSeen } = useChats()
const toast = useToast()

const { data: chat, error: loadError, status: loadStatus } = await useAsyncData(() => `chat-${id.value}`, () => $fetch<ChatDetail>(`/api/chats/${id.value}`), { watch: [id] })
const notFound = computed(() => (loadError.value as { statusCode?: number } | undefined)?.statusCode === 404)
const found = computed(() => !!chat.value)
const title = computed(() => chats.value.find(c => c.id === id.value)?.title || chat.value?.title || (notFound.value ? 'Not found' : 'Chat'))
useHead(() => ({ title: found.value ? `${title.value} · piano` : 'piano' }))

const { messages, live, owner: streamOwner, queued, loadingOlder, loadOlder } = useChatStream(id, found, n => toast.add({ title: n.message, color: n.color }))
const { guard } = useTrust()

// Owner: the stream's value wins, else the detail (re-polled so a terminal takeover shows up).
const owner = computed(() => streamOwner.value !== undefined ? streamOwner.value : chat.value?.owner ?? null)
const readOnly = computed(() => owner.value === 'terminal')
usePoll(async () => {
  if (!found.value) return
  const d = await $fetch<ChatDetail>(`/api/chats/${id.value}`).catch(() => undefined)
  if (d && d.id === id.value) chat.value = { ...d, model: chat.value?.model ?? d.model }
}, 5000)

// --- optimistic user messages; dropped when the real entry (newer seq, same text) arrives
interface Pending { requestId: string; text: string; baseSeq: number; queued: boolean }
const pending = ref<Pending[]>([])
const lastSeq = () => messages.value.at(-1)?.seq ?? -1
const open = computed(() => pending.value.filter(p => !messages.value.some(m => m.role === 'user' && m.seq > p.baseSeq && m.parts.some(x => x.type === 'text' && x.text === p.text))))

type Row = { id: string; role: 'user' | 'assistant'; parts: ChatMessage['parts']; error?: string; live?: boolean; queued?: boolean }
const rows = computed<Row[]>(() => {
  const out: Row[] = messages.value.map(m => ({ id: m.id, role: m.role, parts: m.parts, error: m.error }))
  const user = (p: { requestId?: string; text: string }, i: number, q: boolean): Row => ({ id: `opt-${p.requestId ?? `q${i}`}`, role: 'user', parts: [{ type: 'text', text: p.text }], queued: q })
  open.value.filter(p => !p.queued).forEach((p, i) => out.push(user(p, i, false)))
  const l = live.value
  if (l.status === 'running' || l.text || l.thinking || l.tools?.length) {
    const parts: ChatMessage['parts'] = []
    if (l.thinking) parts.push({ type: 'reasoning', text: l.thinking })
    parts.push(...(l.tools ?? []))
    if (l.text) parts.push({ type: 'text', text: l.text })
    out.push({ id: 'live', role: 'assistant', parts, live: true })
  }
  // Steer messages waiting for the next turn: ours, plus any the server reports.
  const mine = open.value.filter(p => p.queued)
  mine.forEach((p, i) => out.push(user(p, i, true)))
  ;(queued.value ?? []).filter(t => !mine.some(p => p.text === t)).forEach((t, i) => out.push(user({ text: t }, i + mine.length, true)))
  return out
})
const rowById = computed(() => new Map(rows.value.map(r => [r.id, r])))

const running = computed(() => live.value.status === 'running' || open.value.some(p => !p.queued) && live.value.status !== 'error')
const chatStatus = computed(() => !running.value ? 'ready' : live.value.text || live.value.thinking ? 'streaming' : 'submitted')

// Title and order change after a turn: refresh the sidebar and the header once a run ends.
watch(() => live.value.status, async (s, prev) => {
  if (prev === 'running' && s !== 'running') {
    void refresh()
    const d = await $fetch<ChatDetail>(`/api/chats/${id.value}`).catch(() => undefined)
    if (d) chat.value = d
  }
})

const input = ref('')
const send = async () => {
  const text = input.value.trim()
  if (!text || readOnly.value) return
  const p: Pending = { requestId: crypto.randomUUID(), text, baseSeq: lastSeq(), queued: running.value }
  pending.value.push(p)
  input.value = ''
  try {
    const r = await guard(() => $fetch<{ disposition?: string }>(`/api/chats/${id.value}/messages`, { method: 'POST', body: { text, requestId: p.requestId } }))
    if (r?.disposition === 'queued') p.queued = true
    if (r?.disposition === 'handled') pending.value = pending.value.filter(x => x !== p)
  } catch (e) {
    pending.value = pending.value.filter(x => x !== p)
    input.value = text
    const m = apiError(e, 'Message not sent. Try again.')
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  }
}
// Like pi's Esc: queued texts come back into the composer.
const stop = async () => {
  try {
    const r = await $fetch<unknown>(`/api/chats/${id.value}/abort`, { method: 'POST' })
    const o = r as { cleared?: unknown; queued?: unknown; texts?: unknown } | null
    const list = [r, o?.cleared, o?.queued, o?.texts].find(Array.isArray) as unknown[] | undefined
    const texts = (list ?? []).filter((t): t is string => typeof t === 'string' && !!t)
    pending.value = pending.value.filter(p => !p.queued)
    if (texts.length) input.value = [...texts, input.value].filter(Boolean).join('\n\n')
  } catch (e) { toast.add({ title: apiError(e, 'Could not stop the run.').message, color: 'error' }) }
}
watch(id, () => { pending.value = []; input.value = '' })

// --- extension dialog
const answering = ref(false)
const answer = async (body: { value?: string; confirmed?: boolean; cancelled?: true }) => {
  const d = live.value.dialog
  if (!d || answering.value) return
  answering.value = true
  try { await $fetch(`/api/chats/${id.value}/ui`, { method: 'POST', body: { requestId: d.requestId, ...body } }) }
  catch (e) { toast.add({ title: apiError(e, 'Could not send the answer.').message, color: 'error' }) }
  finally { answering.value = false }
}

// --- hand the session to the terminal (herdr tab running `pi --session`)
const opening = ref(false)
const openInTerminal = async () => {
  opening.value = true
  try {
    await $fetch(`/api/chats/${id.value}/open-in-terminal`, { method: 'POST' })
    toast.add({ title: 'Opened in terminal. Resume there to see piano\'s turns.' })
  } catch (e) { toast.add({ title: apiError(e, 'Could not open in terminal.').message, color: 'error' }) }
  finally { opening.value = false }
}

// --- load older when the top sentinel scrolls into view, keeping the viewport where it was
const top = useTemplateRef<HTMLElement>('top')
const scroller = (el: HTMLElement | null) => {
  for (let n = el?.parentElement; n; n = n.parentElement) if (/(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n
}
const older = async () => {
  const sc = scroller(top.value)
  const before = sc?.scrollHeight ?? 0
  await loadOlder()
  await nextTick()
  if (sc) sc.scrollTop += sc.scrollHeight - before
}
onMounted(() => {
  const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) void older() })
  watch(top, (el, _, onCleanup) => { if (el) { io.observe(el); onCleanup(() => io.unobserve(el)) } }, { immediate: true })
  onBeforeUnmount(() => io.disconnect())
})

// --- model picker: seeded from the chat, PATCH on change, rolled back on error
const modelState = ref<ChatModel | null>(null)
watch(() => chat.value?.model ?? null, (m) => { modelState.value = m }, { immediate: true })
const model = computed({
  get: () => modelState.value,
  async set(next) {
    if (!next) return
    const prev = modelState.value
    modelState.value = next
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
const seen = () => { if (found.value && document.visibilityState === 'visible') void markSeen(id.value) }
onMounted(() => {
  document.addEventListener('visibilitychange', seen)
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', seen))
})
watch([id, found], seen, { immediate: import.meta.client })
// A reply finishing while the tab is visible (seen in the polled list) counts as read.
watch(() => chats.value.find(c => c.id === id.value)?.status, (s) => { if (s === 'done') seen() })
</script>

<template>
  <UDashboardPanel :ui="{ body: 'p-0 sm:p-0 gap-0' }">
    <template #header>
      <UDashboardNavbar icon="i-lucide-message-square" :title="title" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template v-if="found" #right>
          <UButton v-if="chat?.project" :to="`/project/${chat.project.id}`" :label="chat.project.name" icon="i-lucide-folder" color="neutral" variant="ghost" size="sm" />
          <UButton v-if="!readOnly && !running" label="Open in terminal" icon="i-lucide-square-terminal" color="neutral" variant="ghost" size="sm" :loading="opening" @click="openInTerminal" />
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
        <div ref="top" class="h-px" aria-hidden="true" />
        <p v-if="loadingOlder" class="pb-2 text-center text-xs text-muted">Loading earlier messages…</p>
        <UChatMessages :messages="rows" :status="chatStatus" :user="{ variant: 'soft' }" :assistant="{ variant: 'naked' }" :should-auto-scroll="true">
          <template #content="{ message }">
            <template v-for="(part, i) in (rowById.get(message.id)?.parts ?? [])" :key="i">
              <UChatReasoning v-if="part.type === 'reasoning'" :text="part.text" :streaming="!!rowById.get(message.id)?.live && !live.text" />
              <ChatToolCall v-else-if="part.type === 'tool'" :tool="part" :running="!!rowById.get(message.id)?.live" />
              <p v-else-if="part.type === 'note'" class="whitespace-pre-wrap break-words text-sm italic text-muted">{{ part.text }}</p>
              <ChatText v-else-if="part.type === 'text'" :text="part.text" :streaming="!!rowById.get(message.id)?.live" />
            </template>
            <p v-if="rowById.get(message.id)?.queued" class="mt-1 text-xs text-muted">Queued for the next turn</p>
            <p v-if="rowById.get(message.id)?.error" class="mt-2 text-sm text-error" role="alert">{{ rowById.get(message.id)?.error }}</p>
          </template>
        </UChatMessages>
        <p v-if="live.status === 'error' && live.error" class="mt-2 text-sm text-error" role="alert">{{ live.error }}</p>
      </UContainer>
    </template>

    <template v-if="found" #footer>
      <UContainer class="w-full space-y-2 pb-[env(safe-area-inset-bottom)]">
        <ChatDialogCard v-if="live.dialog && !readOnly" :dialog="live.dialog" :busy="answering" @answer="answer" />
        <div v-if="readOnly" class="flex items-center gap-2 rounded-lg bg-(--ui-bg-panel) p-3 text-sm text-muted" role="status">
          <UIcon name="i-lucide-square-terminal" class="size-4 shrink-0" aria-hidden="true" />
          <span>Open in terminal · <code>pi</code> in {{ chat?.terminal?.workspaceId ?? 'herdr' }}. Following live, read-only.</span>
        </div>
        <UChatPrompt v-else v-model="input" placeholder="Message piano…" enterkeyhint="send" :maxrows="8" @submit="send">
          <template #footer>
            <div class="ms-auto flex min-w-0 items-center gap-1">
              <ChatModelPicker v-model="model" />
              <UChatPromptSubmit :status="chatStatus" :disabled="!input.trim() && chatStatus === 'ready'" @stop="stop" />
            </div>
          </template>
        </UChatPrompt>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>
