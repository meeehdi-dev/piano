<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

const props = defineProps<{ tool: Extract<ChatPart, { type: 'tool' }>; running?: boolean }>()

const short = computed(() => toolLabel(props.tool.args))
const full = computed(() => typeof props.tool.args === 'string' ? props.tool.args : JSON.stringify(props.tool.args, null, 2))
const pending = computed(() => !!props.running && props.tool.result === undefined)
</script>

<template>
  <UChatTool class="rounded-lg bg-(--ui-bg-base) px-3 py-2" :text="tool.name" :suffix="short.length > 80 ? `${short.slice(0, 80)}…` : short" icon="i-lucide-wrench" :loading="pending" :error="!!tool.isError">
    <div class="space-y-2 pb-2 ps-6 text-xs">
      <pre v-if="full && full !== '{}'" class="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-muted">{{ full }}</pre>
      <pre v-if="tool.result ?? tool.partial" class="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2" :class="tool.isError ? 'text-error' : 'text-toned'">{{ tool.result ?? tool.partial }}</pre>
    </div>
  </UChatTool>
</template>
