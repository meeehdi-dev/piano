<script setup lang="ts">
import type { ChatDetail, ChatMessage } from '#shared/types/chat'

const route = useRoute()
const id = computed(() => String(route.params.id))
const { refresh } = useChats()
const toast = useToast()

const { data: chat, error: loadError, status: loadStatus } = await useAsyncData(() => `chat-${id.value}`, () => $fetch<ChatDetail>(`/api/chats/${id.value}`), { watch: [id] })
const notFound = computed(() => (loadError.value as { statusCode?: number } | undefined)?.statusCode === 404)
const found = computed(() => !!chat.value)
useHead(() => ({ title: chat.value?.title ? `${chat.value.title} · piano` : 'piano' }))

const { messages, live, connection, loadingOlder, loadOlder } = useChatStream(id, found)

// --- optimistic user messages; dropped when the real entry (newer id, same text) arrives
interface Pending { requestId: string; text: string; baseId: number; createdAt: number }
const pending = ref<Pending[]>([])
const lastId = () => messages.value.at(-1)?.id ?? 0
const visible = computed(() => {
  const real = messages.value
  const open = pending.value.filter(p => !real.some(m => m.role === 'user' && m.id > p.baseId && m.parts.some(x => x.type === 'text' && x.text === p.text)))
  return { real, open }
})

type Row = { id: string; role: 'user' | 'assistant'; parts: ChatMessage['parts']; error?: string; live?: boolean }
const rows = computed<Row[]>(() => {
  const out: Row[] = visible.value.real.map(m => ({ id: String(m.id), role: m.role, parts: m.parts, error: m.error }))
  for (const p of visible.value.open) out.push({ id: `opt-${p.requestId}`, role: 'user', parts: [{ type: 'text', text: p.text }] })
  const l = live.value
  if (l.status === 'running' || l.text || l.thinking) {
    const parts: ChatMessage['parts'] = []
    if (l.thinking) parts.push({ type: 'reasoning', text: l.thinking })
    if (l.text) parts.push({ type: 'text', text: l.text })
    out.push({ id: 'live', role: 'assistant', parts, live: true })
  }
  return out
})

const running = computed(() => live.value.status === 'running' || visible.value.open.length > 0 && live.value.status !== 'error')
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
  if (!text || running.value) return
  const p: Pending = { requestId: crypto.randomUUID(), text, baseId: lastId(), createdAt: Date.now() }
  pending.value.push(p)
  input.value = ''
  try {
    await $fetch(`/api/chats/${id.value}/messages`, { method: 'POST', body: { text, requestId: p.requestId } })
  } catch (e) {
    pending.value = pending.value.filter(x => x !== p)
    input.value = text
    toast.add({ title: apiError(e, 'Message not sent. Try again.').message, color: 'error' })
  }
}
const stop = () => $fetch(`/api/chats/${id.value}/abort`, { method: 'POST' }).catch(e => toast.add({ title: apiError(e, 'Could not stop the run.').message, color: 'error' }))
watch(id, () => { pending.value = []; input.value = '' })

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

const dot = computed(() => connection.value === 'open' ? 'bg-success' : connection.value === 'connecting' ? 'bg-warning' : 'bg-error')
const dotLabel = computed(() => ({ open: 'Connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…' })[connection.value])
const model = computed(() => chat.value?.model ? `${chat.value.model.modelId}` : undefined)
</script>

<template>
  <UDashboardPanel :ui="{ body: 'p-0 sm:p-0 gap-0' }">
    <template #header>
      <UDashboardNavbar :title="chat?.title || (notFound ? 'Not found' : 'Chat')" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template v-if="found" #right>
          <UBadge v-if="model" :label="model" color="neutral" variant="subtle" class="max-w-40 truncate" />
          <span role="status" class="flex items-center gap-1.5 text-xs text-muted">
            <span class="size-2 rounded-full" :class="dot" aria-hidden="true" /><span class="sr-only sm:not-sr-only">{{ dotLabel }}</span>
          </span>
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
            <template v-for="(part, i) in (rows.find(r => r.id === message.id)?.parts ?? [])" :key="i">
              <UChatReasoning v-if="part.type === 'reasoning'" :text="part.text" :streaming="!!rows.find(r => r.id === message.id)?.live && !live.text" />
              <ChatText v-else :text="part.text" />
            </template>
            <p v-if="rows.find(r => r.id === message.id)?.error" class="mt-2 text-sm text-error" role="alert">{{ rows.find(r => r.id === message.id)?.error }}</p>
          </template>
        </UChatMessages>
        <p v-if="live.status === 'error' && live.error" class="mt-2 text-sm text-error" role="alert">{{ live.error }}</p>
      </UContainer>
    </template>

    <template v-if="found" #footer>
      <UContainer class="w-full pb-[env(safe-area-inset-bottom)]">
        <UChatPrompt v-model="input" placeholder="Message piano…" enterkeyhint="send" :maxrows="8" @submit="send">
          <UChatPromptSubmit :status="chatStatus" :disabled="!input.trim()" @stop="stop" />
        </UChatPrompt>
        <p class="hidden pt-1 text-center text-xs text-muted lg:block"><UKbd value="enter" /> to send · <UKbd value="shift" /> <UKbd value="enter" /> for a new line</p>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>
