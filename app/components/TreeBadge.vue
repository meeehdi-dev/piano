<script setup lang="ts">
import type { ChatStatus } from '#shared/types/chat'

defineOptions({ inheritAttrs: false })
defineProps<{ parts: { status: ChatStatus; count: number }[]; tip: string; label: string }>()
</script>

<template>
  <!-- Focus moves here after a click on the strip: only keyboard focus may open the tooltip. -->
  <UTooltip :text="tip" ignore-non-keyboard-focus>
    <button
      v-bind="$attrs"
      type="button"
      :aria-label="label"
      aria-expanded="false"
      class="flex h-5 shrink-0 items-center gap-1 rounded-md bg-(--ui-bg-base) px-1 py-0.5 text-xs tabular-nums text-muted hover:bg-elevated"
    >
      <template v-for="(p, i) in parts" :key="p.status">
        <USeparator v-if="i" orientation="vertical" class="px-0.5 h-3" />
        <span class="inline-flex items-center gap-1" aria-hidden="true"
          ><ChatStatusDot :status="p.status" small />{{ p.count }}</span
        >
      </template>
    </button>
  </UTooltip>
</template>
