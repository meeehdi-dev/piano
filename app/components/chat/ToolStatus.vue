<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

defineProps<{ tool: Extract<ChatPart, { type: 'tool' }>; running?: boolean }>()
</script>

<template>
  <UIcon
    v-if="running && tool.result === undefined"
    name="i-lucide-loader-circle"
    class="size-4 shrink-0 animate-spin text-warning motion-reduce:animate-none"
    aria-label="Running"
  />
  <UIcon v-else-if="tool.isError" name="i-lucide-x" class="size-4 shrink-0 text-error" aria-label="Failed" />
  <UIcon v-else name="i-lucide-check" class="size-4 shrink-0 text-success" aria-label="Done" />
</template>
