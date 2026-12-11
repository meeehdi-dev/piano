<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

const props = defineProps<{ tool: Extract<ChatPart, { type: 'tool' }>; running?: boolean }>()
const path = computed(() => {
  const p = (props.tool.args as { path?: unknown } | null)?.path
  return (props.tool.name === 'read' || props.tool.name === 'edit') && typeof p === 'string' ? p : ''
})
defineEmits<{ open: [] }>()
// Same colour as ChatToolStatus's icon; layered over the background colour the parent sets.
const glow = computed(() => {
  const c = props.running && props.tool.result === undefined ? 'warning' : props.tool.isError ? 'error' : 'success'
  return { '--tool-glow': `color-mix(in oklab, var(--ui-${c}) 14%, transparent)` }
})
</script>

<template>
  <div class="tool-glow min-w-0 rounded-lg px-3 py-2 text-sm" :style="glow">
    <button type="button" class="flex w-full cursor-pointer items-center gap-2 text-start" aria-haspopup="dialog" @click="$emit('open')">
      <UIcon :name="toolIcon(tool.name)" class="size-4 shrink-0 text-muted" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate"><span class="font-semibold text-highlighted">{{ tool.name }}</span><span v-if="path" class="ms-2 text-muted" :title="path">{{ path.split('/').pop() }}</span></span>
      <ChatToolStatus :tool="tool" :running="running" />
    </button>
    <ChatSubagentCards v-if="tool.agents?.length" class="mt-2" :agents="tool.agents" />
  </div>
</template>
