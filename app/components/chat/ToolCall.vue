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
const lightbox = computed(() => props.tool.name === 'read' && path.value && props.tool.result !== undefined && !props.tool.isError && ['image', 'pdf'].includes(mediaOf(path.value)?.kind ?? ''))
const onOpen = () => lightbox.value ? openFile(path.value, undefined, cwd.value) : emit('open')
// Answered questionnaire: Q → A inline under the header.
const qa = computed(() => {
  const t = props.tool
  if (t.name !== 'questionnaire' || t.isError || t.result === undefined) return
  const b = resultView(t.name, t.result, undefined, t.args).blocks[0]
  return b?.kind === 'qa' ? b.items : undefined
})
// Same colour as ChatToolStatus's icon; layered over the background colour the parent sets.
const status = computed(() => props.running && props.tool.result === undefined ? 'warning' : props.tool.isError ? 'error' : 'success')
// On a status change the glow and icon slide off to the right, swap, then slide back (each half = the CSS transition).
const lit = ref(status.value)
// Starts off-card so a new card slides its glow and icon in like a status change.
const off = ref(true)
onMounted(() => requestAnimationFrame(() => requestAnimationFrame(() => { off.value = false })))
let timer: ReturnType<typeof setTimeout> | undefined
watch(status, (s) => { off.value = true; clearTimeout(timer); timer = setTimeout(() => { lit.value = s; off.value = false }, 300) })
onBeforeUnmount(() => clearTimeout(timer))
const glow = computed(() => ({ '--tool-glow': `color-mix(in oklab, var(--ui-${lit.value}) 14%, transparent)` }))
</script>

<template>
  <div class="tool-glow min-w-0 rounded-lg px-3 py-2 text-sm" :class="off && 'tool-glow-off'" :style="glow">
    <button type="button" class="flex w-full cursor-pointer items-center gap-2 text-start" aria-haspopup="dialog" @click="onOpen">
      <UIcon :name="toolIcon(tool.name)" class="size-4 shrink-0 text-muted" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate"><span class="font-semibold text-highlighted">{{ tool.name }}</span><span v-if="path" class="ms-2 text-muted" :title="path">{{ path.split('/').pop() }}</span></span>
      <!-- Follows `lit`, not the live status, so the icon swaps while it's faded out with the glow. -->
      <span class="tool-glow-icon grid shrink-0">
        <UIcon v-if="lit === 'warning'" name="i-lucide-loader-circle" class="size-4 animate-spin text-warning motion-reduce:animate-none" aria-label="Running" />
        <UIcon v-else-if="lit === 'error'" name="i-lucide-x" class="size-4 text-error" aria-label="Failed" />
        <UIcon v-else name="i-lucide-check" class="size-4 text-success" aria-label="Done" />
      </span>
    </button>
    <dl v-if="qa" class="mt-1.5 space-y-1 ps-6 text-xs">
      <div v-for="(it, i) in qa" :key="i" class="wrap-anywhere">
        <dt class="inline text-muted">{{ it.q }}</dt>
        <span class="mx-1 text-dimmed" aria-hidden="true">→</span>
        <dd class="inline text-highlighted">{{ it.a ?? '(no answer)' }}</dd>
      </div>
    </dl>
    <ChatSubagentCards v-if="tool.agents?.length" class="mt-2" :agents="tool.agents" />
  </div>
</template>
