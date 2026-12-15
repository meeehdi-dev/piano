<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

const props = defineProps<{ tool: Extract<ChatPart, { type: 'tool' }>; running?: boolean }>()
const path = computed(() => {
  const p = (props.tool.args as { path?: unknown } | null)?.path
  return (props.tool.name === 'read' || props.tool.name === 'edit') && typeof p === 'string' ? p : ''
})
const emit = defineEmits<{ open: [] }>()
const cwd = inject<Ref<string | undefined>>('fileCwd', ref(undefined))
// A successful read of an image/pdf opens the file lightbox instead of the tool modal.
const onOpen = () => (readMedia(props.tool) ? openFile(path.value, undefined, cwd.value) : emit('open'))
// Answered questionnaire: message, then Q → A inline under the header (pending: the card shows the message).
const qa = computed(() => {
  const t = props.tool
  if (t.name !== 'questionnaire' || t.isError || t.result === undefined) return
  const blocks = resultView(t.name, t.result, undefined, t.args).blocks
  return blocks.some((b) => b.kind === 'qa') ? blocks : undefined
})
// Same colour as ChatToolStatus's icon; layered over the background colour the parent sets.
const status = computed(() =>
  props.running && props.tool.result === undefined ? 'warning' : props.tool.isError ? 'error' : 'success',
)
// On a status change the glow and icon slide off to the right, swap, then slide back (each half = the CSS transition).
const lit = ref(status.value)
// A running card appearing after the page settled starts off-card and slides in like a status change;
// cards already there on arrival (or loaded from history) show their glow at once.
const settled = inject<Ref<boolean>>('piano:toolSettled', ref(true))
const off = ref(settled.value && !!props.running)
if (off.value)
  onMounted(() =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        off.value = false
      }),
    ),
  )
let timer: ReturnType<typeof setTimeout> | undefined
watch(status, (s) => {
  off.value = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    lit.value = s
    off.value = false
  }, 300)
})
onBeforeUnmount(() => clearTimeout(timer))
// Orchestration tools (subagent, questionnaire) get no glow or status icon.
const plain = computed(() => props.tool.name === 'subagent' || props.tool.name === 'questionnaire')
const glow = computed(() => ({ '--tool-glow': `color-mix(in oklab, var(--ui-${lit.value}) 14%, transparent)` }))
</script>

<template>
  <div
    class="min-w-0 rounded-lg px-3 py-2 text-sm"
    :class="[
      !plain && 'tool-glow',
      off && 'tool-glow-off',
      tool.agents?.length && 'flex max-h-[calc(100cqh-1rem)] flex-col pb-3 sm:max-h-[calc(100cqh-2rem)]',
    ]"
    :style="plain ? undefined : glow"
  >
    <button
      type="button"
      class="flex w-full shrink-0 cursor-pointer items-center gap-2 text-start"
      aria-haspopup="dialog"
      @click="onOpen"
    >
      <UIcon :name="toolIcon(tool.name)" class="size-4 shrink-0 text-muted" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate"
        ><span class="font-semibold text-highlighted">{{ tool.name }}</span
        ><span v-if="path" class="ms-2 text-muted" :title="path">{{ path.split('/').pop() }}</span></span
      >
      <!-- Follows `lit`, not the live status, so the icon swaps while it's faded out with the glow. -->
      <span v-if="!plain" class="tool-glow-icon grid shrink-0">
        <UIcon
          v-if="lit === 'warning'"
          name="i-lucide-loader-circle"
          class="size-4 animate-spin text-warning motion-reduce:animate-none"
          aria-label="Running"
        />
        <UIcon v-else-if="lit === 'error'" name="i-lucide-x" class="size-4 text-error" aria-label="Failed" />
        <UIcon v-else name="i-lucide-check" class="size-4 text-success" aria-label="Done" />
      </span>
    </button>
    <div v-if="qa" class="mt-1.5 space-y-2">
      <template v-for="(b, i) in qa" :key="i">
        <div v-if="b.kind === 'md'" class="text-sm *:*:first:mt-0">
          <ChatText :text="b.text" :streaming="false" />
        </div>
        <div
          v-else-if="b.kind === 'qa' && i > 0 && qa[i - 1]?.kind === 'md'"
          class="h-px bg-(--ui-bg-panel)"
          role="separator"
        />
        <dl v-if="b.kind === 'qa'" class="space-y-1 text-xs">
          <div v-for="(it, j) in b.items" :key="j" class="wrap-anywhere whitespace-pre-wrap">
            <dt class="inline text-muted">{{ it.q }}</dt>
            <span class="mx-1 text-dimmed" aria-hidden="true">→</span>
            <dd class="inline text-highlighted">{{ it.a ?? '(no answer)' }}</dd>
          </div>
        </dl>
        <p v-else-if="b.kind === 'text'" class="wrap-anywhere whitespace-pre-wrap text-xs text-muted">
          <span v-if="b.label">{{ b.label }}: </span>{{ b.text }}
        </p>
      </template>
    </div>
    <ChatSubagentCards v-if="tool.agents?.length" class="mt-2 min-h-0 flex-1" :agents="tool.agents" />
  </div>
</template>
