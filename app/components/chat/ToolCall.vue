<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

const props = defineProps<{ tool: Extract<ChatPart, { type: 'tool' }>; running?: boolean }>()

const emit = defineEmits<{ open: [] }>()
const short = computed(() => toolLabel(props.tool.args))
const pending = computed(() => !!props.running && props.tool.result === undefined)
</script>

<template>
  <UChatTool class="rounded-lg bg-(--ui-bg-base) px-3 py-2" :text="tool.name" :suffix="short.length > 80 ? `${short.slice(0, 80)}…` : short" icon="i-lucide-wrench" :loading="pending" :error="!!tool.isError" :open="false" chevron-icon="i-lucide-maximize-2" @update:open="emit('open')">
    <span />
  </UChatTool>
</template>
