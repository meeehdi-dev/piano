<script setup lang="ts">
import type { ChatStatus } from '#shared/types/chat'

defineProps<{ status: ChatStatus }>()
</script>

<template>
  <span class="grid size-4 shrink-0 place-items-center">
    <UIcon v-if="status === 'running'" name="i-lucide-loader-circle" class="size-4 animate-spin text-muted motion-reduce:animate-none" aria-hidden="true" />
    <UIcon v-else-if="status === 'blocked'" name="i-lucide-circle-help" class="size-4 text-warning" aria-hidden="true" />
    <span v-else-if="status === 'done'" class="size-2 rounded-full bg-primary" aria-hidden="true" />
    <UIcon v-else name="i-lucide-message-square" class="size-3.5 text-dimmed" aria-hidden="true" />
    <span v-if="status === 'running'" class="sr-only">Thinking</span>
    <span v-else-if="status === 'blocked'" class="sr-only">Blocked</span>
    <span v-else-if="status === 'done'" class="sr-only">New reply</span>
    <span v-else class="sr-only">Idle</span>
  </span>
</template>
