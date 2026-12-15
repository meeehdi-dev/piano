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
  stops.forEach((stop) => stop())
  stops.clear()
})
const active = (s: SubagentView['status']) => s === 'pending' || s === 'running'
const shown = computed(() => visibleAgents(props.agents))
const hidden = computed(() => props.agents.flatMap((a, i) => (shown.value.includes(i) ? [] : [a])))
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
    <!-- Parallel agents: columns split by vertical separators (owner's request, an exception to the no-divider rule) -->
    <div
      class="relative isolate flex min-h-0 flex-col gap-3 rounded-md before:absolute before:inset-0 before:-z-10 before:rounded-md before:backdrop-blur-xl bg-(--ui-bg-base)/60 p-2 text-xs sm:flex-row sm:gap-0"
    >
      <template v-for="(i, n) in shown" :key="i">
        <USeparator v-if="n" orientation="vertical" class="hidden self-stretch px-2 sm:flex" />
        <div
          v-for="a in [agents[i]!]"
          :key="0"
          class="flex min-h-0 min-w-0 flex-1 flex-col gap-1 max-sm:min-h-16"
          :class="openPrompts.has(i) && 'max-sm:min-h-36'"
        >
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
              <div class="flex flex-col gap-1">
                <p v-if="a.error" class="whitespace-pre-wrap break-words text-error">Error: {{ a.error }}</p>
                <template v-for="(it, j) in a.items" :key="j">
                  <ChatText
                    v-if="it.type === 'text'"
                    :text="it.text"
                    :streaming="false"
                    class="text-toned [&_*]:text-xs!"
                  />
                  <div v-else-if="it.type === 'thinking'" class="italic text-dimmed [&_*]:text-dimmed! [&_*]:text-xs!">
                    <ChatText :text="it.text" :streaming="false" />
                  </div>
                  <ChatToolCall
                    v-else-if="it.type === 'tool'"
                    :tool="it"
                    :running="active(a.status) && it.result === undefined"
                    class="bg-(--ui-bg-panel)"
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
              class="absolute inset-x-0 top-0 z-10 flex max-h-full flex-col overflow-hidden rounded-md shadow-lg bg-(--ui-bg-base)/80 backdrop-blur-xl"
              :ui="{ content: 'min-h-0 overflow-y-auto' }"
            >
              <template #content>
                <div class="p-2">
                  <ChatText :text="a.task" :streaming="false" class="min-w-0 text-muted [&_*]:text-xs!" />
                  <p v-if="a.sessionFile" class="mt-2 break-all text-xs text-muted">
                    Session: <ChatPathText :text="a.sessionFile" />
                  </p>
                </div>
              </template>
            </UCollapsible>
          </div>
          <div
            class="mt-auto flex shrink-0 items-center gap-1.5 pt-1"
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
      </template>
    </div>
    <div v-if="agents.length > 1" class="flex shrink-0 flex-wrap items-center gap-3 text-xs text-muted">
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
      <span
        v-for="(a, k) in hidden"
        :key="k"
        class="inline-flex items-center gap-1 rounded-md bg-(--ui-bg-base) px-1.5 py-0.5"
      >
        <UIcon
          :name="statusIcon(a.status)"
          class="size-3"
          :class="
            active(a.status)
              ? 'animate-spin text-warning motion-reduce:animate-none'
              : bad(a.status)
                ? 'text-error'
                : 'text-success'
          "
          aria-hidden="true"
        />
        {{ a.agent }}
      </span>
    </div>
    <ChatToolModal v-model="childId" :tools="children" :nav-ids="childNav" :running-ids="childRunning" z="z-60" />
  </div>
</template>
