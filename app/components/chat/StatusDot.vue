<script setup lang="ts">
import type { ChatStatus } from '#shared/types/chat'

defineProps<{ status: ChatStatus; icon?: string }>()
</script>

<template>
  <span class="grid size-4 shrink-0 place-items-center">
    <UIcon
      v-if="status === 'running'"
      name="i-lucide-loader-circle"
      class="size-4 animate-spin text-muted motion-reduce:animate-none"
      aria-hidden="true"
    />
    <UIcon
      v-else-if="status === 'blocked'"
      name="i-lucide-circle-help"
      class="size-4 text-warning"
      aria-hidden="true"
    />
    <span v-else class="relative grid place-items-center">
      <UIcon :name="`i-lucide-${icon ?? 'message-square'}`" class="size-4 text-secondary" aria-hidden="true" />
      <span
        v-if="status === 'done'"
        class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary"
        aria-hidden="true"
      />
    </span>
    <span v-if="status === 'running'" class="sr-only">Thinking</span>
    <span v-else-if="status === 'blocked'" class="sr-only">Blocked</span>
    <span v-else-if="status === 'done'" class="sr-only">New reply</span>
    <span v-else class="sr-only">Idle</span>
  </span>
</template>
