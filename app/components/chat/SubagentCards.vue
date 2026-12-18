<script setup lang="ts">
import type { SubagentView } from '#shared/types/chat'
import { NEAR } from '~/utils/stick'

const props = defineProps<{ agents: SubagentView[] }>()

const childId = ref<string>()
const children = computed(() => props.agents.flatMap((a) => a.items.filter((it) => it.type === 'tool')))
const childRunning = computed(
  () =>
    new Set(
      props.agents.flatMap((a) =>
        (active(a.status) ? a.items : []).flatMap((it) =>
          it.type === 'tool' && it.result === undefined ? [it.id] : [],
        ),
      ),
    ),
)
// ←/→ in the child modal stay within the agent that owns the open call.
const childNav = computed(() =>
  (props.agents.find((a) => a.items.some((it) => it.type === 'tool' && it.id === childId.value))?.items ?? []).flatMap(
    (it) => (it.type === 'tool' ? [it.id] : []),
  ),
)
// Keeps the parent modal's ←/→ shortcuts quiet while a child modal is open.
const busy = inject<Ref<boolean> | null>('piano:childModal', null)
watch(childId, (v) => {
  if (busy) busy.value = !!v
})

// Prompts start collapsed; keyed by agent index.
const openPrompts = reactive(new Set<number>())
const togglePrompt = (i: number) => {
  if (!openPrompts.delete(i)) openPrompts.add(i)
}
// Each agent's item list follows its end while the user is at the bottom.
const stops = new Map<HTMLElement, () => void>()
const follow = (el: unknown) => {
  if (!(el instanceof HTMLElement) || stops.has(el)) return
  let atEnd = true
  const onScroll = () => {
    atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR
  }
  const ro = new ResizeObserver(() => {
    if (atEnd) el.scrollTop = el.scrollHeight
  })
  el.addEventListener('scroll', onScroll)
  ro.observe(el)
  ro.observe(el.firstElementChild!)
  stops.set(el, () => {
    el.removeEventListener('scroll', onScroll)
    ro.disconnect()
  })
}
// Vue calls the ref with null (no element) when a column goes away; drop observers of detached scrollers.
const prune = () =>
  stops.forEach((stop, el) => {
    if (!el.isConnected) {
      stop()
      stops.delete(el)
    }
  })
onUpdated(prune)
onBeforeUnmount(() => {
  track.value?.removeEventListener('scroll', update)
  trackRo?.disconnect()
  stops.forEach((stop) => stop())
  stops.clear()
})
const active = (s: SubagentView['status']) => s === 'pending' || s === 'running'
const many = computed(() => props.agents.length > 2)
const trackId = useId()
const track = ref<HTMLElement>()
const atStart = ref(true)
const atEnd = ref(true)
const update = () => {
  const el = track.value
  if (!el) return
  const e = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth)
  atStart.value = e.start
  atEnd.value = e.end
}
// Fade only the sides that hide content.
const mask = computed(() =>
  many.value && !(atStart.value && atEnd.value)
    ? `linear-gradient(to right, ${atStart.value ? '#000 0' : 'transparent 0, #000 2rem'}, ${atEnd.value ? '#000 100%' : '#000 calc(100% - 2rem), transparent 100%'})`
    : undefined,
)
const page = (dir: 1 | -1) => {
  const el = track.value
  if (!el || (dir < 0 ? atStart.value : atEnd.value)) return
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const base = el.getBoundingClientRect().left - el.scrollLeft
  const cards = [...el.children].map((c) => {
    const r = c.getBoundingClientRect()
    return { start: r.left - base, end: r.right - base }
  })
  el.scrollTo({
    left: carouselTarget(cards, el.scrollLeft, el.clientWidth, dir),
    behavior: reduced ? 'instant' : 'smooth',
  })
}
let trackRo: ResizeObserver | undefined
onMounted(() => {
  track.value?.addEventListener('scroll', update, { passive: true })
  trackRo = new ResizeObserver(update)
  if (track.value) trackRo.observe(track.value)
  update()
})
onUpdated(update)
const running = computed(() => props.agents.filter((a) => active(a.status)).length)
const failed = computed(() => props.agents.filter((a) => bad(a.status)).length)
const done = computed(() => props.agents.length - running.value - failed.value)
const statusIcon = (s: SubagentView['status']) =>
  active(s) ? 'i-lucide-loader-circle' : bad(s) ? 'i-lucide-x' : 'i-lucide-check'
const bad = (s: SubagentView['status']) => s === 'failed' || s === 'aborted'
const usageLine = (a: SubagentView) => {
  const u = a.usage
  if (!u) return ''
  const p: string[] = []
  if (u.turns) p.push(`${u.turns} turn${u.turns > 1 ? 's' : ''}`)
  if (u.input) p.push(`↑${formatTokens(u.input)}`)
  if (u.output) p.push(`↓${formatTokens(u.output)}`)
  if (u.cost) p.push(`$${u.cost.toFixed(4)}`)
  if (u.contextTokens > 0) p.push(`ctx:${formatTokens(u.contextTokens)}`)
  if (a.model) p.push(a.model)
  return p.join(' ')
}
</script>

<template>
  <div class="flex min-h-0 flex-col gap-2">
    <div
      :id="trackId"
      ref="track"
      class="relative flex min-h-0 gap-2 text-xs"
      :class="
        many
          ? 'flex-row overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain'
          : 'flex-col sm:flex-row'
      "
      :style="{ maskImage: mask }"
    >
      <div
        v-for="(a, i) in agents"
        :key="i"
        class="flex min-h-0 min-w-0 flex-col gap-2 rounded-md bg-(--ui-bg-panel) p-2 max-sm:min-h-16"
        :class="[
          many ? 'relative shrink-0 snap-start basis-[calc((100%-1rem)/2.5)] max-sm:basis-[80%]' : 'flex-1',
          openPrompts.has(i) && !many && 'max-sm:min-h-36',
        ]"
      >
        <span v-if="many" aria-hidden="true" class="pointer-events-none absolute inset-0 snap-end" />
        <div class="flex shrink-0 items-center gap-1.5">
          <span class="font-semibold text-highlighted" :title="`Agent defined in ${a.source} scope`">{{
            a.agent
          }}</span>
          <span v-if="a.step" class="text-muted">step {{ a.step }}</span>
          <UButton
            v-if="a.task"
            color="neutral"
            variant="link"
            size="xs"
            class="ms-auto p-0 text-muted"
            label="Prompt"
            trailing-icon="i-lucide-chevron-down"
            :ui="{ trailingIcon: ['size-3.5 transition-transform duration-200', openPrompts.has(i) && 'rotate-180'] }"
            :aria-expanded="openPrompts.has(i)"
            @click="togglePrompt(i)"
          />
        </div>
        <div class="relative flex min-h-0 flex-1 flex-col" :class="openPrompts.has(i) && 'min-h-24'">
          <div :ref="follow" class="min-h-0 overflow-y-auto">
            <div class="flex flex-col gap-2">
              <p v-if="a.error" class="whitespace-pre-wrap break-words text-error">Error: {{ a.error }}</p>
              <template v-for="(it, j) in a.items" :key="j">
                <ChatText
                  v-if="it.type === 'text'"
                  :text="it.text"
                  :streaming="false"
                  :class="['text-toned', compactProse]"
                />
                <div v-else-if="it.type === 'thinking'" :class="reasoningProse">
                  <ChatText :text="it.text" :streaming="false" />
                </div>
                <ChatToolCall
                  v-else-if="it.type === 'tool'"
                  :tool="it"
                  :running="active(a.status) && it.result === undefined"
                  class="bg-(--ui-bg-base)"
                  @open="childId = it.id"
                />
              </template>
              <p v-if="!a.error && !a.items.length" class="text-muted">(no output)</p>
            </div>
          </div>
          <!-- Overlays the log (absolute) so opening never shifts the layout; UCollapsible animates the height, max-h-full caps it. -->
          <UCollapsible
            v-if="a.task"
            :open="openPrompts.has(i)"
            class="absolute -inset-x-2 top-0 z-10 flex max-h-full flex-col overflow-hidden rounded-b-md shadow-xl shadow-black/40 bg-(--ui-bg-panel)"
            :ui="{ content: 'min-h-0 overflow-y-auto' }"
          >
            <template #content>
              <div class="flex flex-col gap-2 p-2">
                <ChatText :text="a.task" :streaming="false" :class="['min-w-0 text-muted', compactProse]" />
                <p v-if="a.sessionFile" class="break-all text-xs text-muted">
                  Session: <ChatPathText :text="a.sessionFile" />
                </p>
              </div>
            </template>
          </UCollapsible>
        </div>
        <div
          class="flex shrink-0 items-center gap-1.5"
          :class="active(a.status) ? 'text-warning' : bad(a.status) ? 'text-error' : 'text-success'"
        >
          <UIcon
            :name="statusIcon(a.status)"
            class="size-3.5 shrink-0"
            :class="active(a.status) && 'animate-spin motion-reduce:animate-none'"
            aria-hidden="true"
          />
          <span>{{ a.status }}</span>
          <span v-if="usageLine(a)" class="min-w-0 truncate text-dimmed">· {{ usageLine(a) }}</span>
        </div>
      </div>
    </div>
    <div v-if="agents.length > 1" class="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted">
      <span v-if="running" class="inline-flex items-center gap-1"
        ><UIcon
          name="i-lucide-loader-circle"
          class="size-3.5 animate-spin text-warning motion-reduce:animate-none"
          aria-hidden="true"
        />{{ running }} running</span
      >
      <span v-if="done" class="inline-flex items-center gap-1"
        ><UIcon name="i-lucide-check" class="size-3.5 text-success" aria-hidden="true" />{{ done }} done</span
      >
      <span v-if="failed" class="inline-flex items-center gap-1"
        ><UIcon name="i-lucide-x" class="size-3.5 text-error" aria-hidden="true" />{{ failed }} failed</span
      >
      <span v-if="many" class="ms-auto inline-flex gap-1">
        <UButton
          icon="i-lucide-chevron-left"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Previous workers"
          :aria-controls="trackId"
          :aria-disabled="atStart"
          @click="page(-1)"
        />
        <UButton
          icon="i-lucide-chevron-right"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Next workers"
          :aria-controls="trackId"
          :aria-disabled="atEnd"
          @click="page(1)"
        />
      </span>
    </div>
    <ChatToolModal v-model="childId" :tools="children" :nav-ids="childNav" :running-ids="childRunning" z="z-60" />
  </div>
</template>
