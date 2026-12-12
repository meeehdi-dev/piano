<script setup lang="ts">
import type { ChatStatus } from '#shared/types/chat'

defineOptions({ inheritAttrs: false })
defineProps<{ icon: string; count: number; tip: string; label: string; status?: ChatStatus }>()
</script>

<template>
  <!-- Focus moves here after a click on the strip: only keyboard focus may open the tooltip. -->
  <UTooltip :text="tip" ignore-non-keyboard-focus>
    <button
      v-bind="$attrs"
      type="button"
      :aria-label="label"
      aria-expanded="false"
      class="flex h-5 shrink-0 items-center gap-1 rounded-md bg-(--ui-bg-base) px-1.5 text-xs tabular-nums text-muted hover:bg-elevated"
    >
      <ChatStatusDot v-if="status" :status="status" />
      <UIcon v-else :name="icon" class="size-4 shrink-0" aria-hidden="true" />
      <span aria-hidden="true">{{ count }}</span>
    </button>
  </UTooltip>
</template>
