<script setup lang="ts">
import type { ChatStatus } from '#shared/types/chat'

// small: size-3, matching the other inline badge icons (GitStat).
const props = defineProps<{ status: ChatStatus; icon?: string; small?: boolean }>()
const size = computed(() => (props.small ? 'size-3' : 'size-4'))
</script>

<template>
  <span class="grid shrink-0 place-items-center" :class="size">
    <UIcon
      v-if="status === 'running'"
      name="i-lucide-loader-circle"
      class="animate-spin text-muted motion-reduce:animate-none"
      :class="size"
      aria-hidden="true"
    />
    <UIcon
      v-else-if="status === 'blocked'"
      name="i-lucide-circle-help"
      class="text-warning"
      :class="size"
      aria-hidden="true"
    />
    <span v-else class="relative grid place-items-center">
      <UIcon :name="`i-lucide-${icon ?? 'message-square'}`" class="text-secondary" :class="size" aria-hidden="true" />
      <span
        v-if="status === 'done'"
        class="absolute -top-0.5 -right-0.5 rounded-full bg-primary"
        :class="small ? 'size-1' : 'size-1.5'"
        aria-hidden="true"
      />
    </span>
    <span v-if="status === 'running'" class="sr-only">Thinking</span>
    <span v-else-if="status === 'blocked'" class="sr-only">Blocked</span>
    <span v-else-if="status === 'done'" class="sr-only">New reply</span>
    <span v-else class="sr-only">Idle</span>
  </span>
</template>
