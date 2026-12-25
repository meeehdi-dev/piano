<script setup lang="ts">
const props = defineProps<{ collapsed?: boolean }>()
// The layout polls: the mobile drawer can mount a second copy of this.
const { usage } = useClaudeUsage()
const now = useNow()
const rows = computed(() =>
  [
    { key: '5h', name: '5-hour limit', window: usage.value?.fiveHour },
    { key: '7d', name: '7-day limit', window: usage.value?.sevenDay },
  ].map((r) => ({ ...r, ...usageRow(r.window, now.value) })),
)
const message = computed(
  () => ({ none: 'No Claude limits', error: 'Usage unavailable' })[usage.value?.state as string] ?? '',
)
</script>

<template>
  <div
    v-if="message"
    class="text-xs text-muted"
    :class="props.collapsed ? 'grid size-8 place-items-center' : 'min-w-0 flex-1 truncate'"
  >
    <UIcon v-if="props.collapsed" name="i-lucide-gauge" class="size-5" aria-hidden="true" />
    <span :class="props.collapsed && 'sr-only'">{{ message }}</span>
  </div>
  <!-- Expanded: stretched to the height of the buttons beside it, first row at the top, second at the bottom. -->
  <div
    v-else
    role="group"
    :aria-label="usage?.state === 'stale' ? 'Claude usage, last refresh failed' : 'Claude usage'"
    class="tabular-nums"
    :class="[
      props.collapsed
        ? 'flex flex-col items-center gap-3 text-xs'
        : 'grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto_auto] content-between items-center gap-x-1.5 self-stretch pointer-coarse:lg:gap-x-1 text-[0.6875rem] leading-3',
      usage?.state === 'stale' && 'opacity-60',
    ]"
  >
    <!-- The bar's label says it all, so the texts are hidden from screen readers. -->
    <div v-for="r in rows" :key="r.key" :class="props.collapsed ? 'flex w-8 flex-col-reverse gap-1' : 'contents'">
      <span v-if="!props.collapsed" class="text-muted" aria-hidden="true">{{ r.key }}</span>
      <div
        role="progressbar"
        :aria-label="`${r.name}: ${r.text}`"
        :aria-valuenow="r.pct"
        aria-valuemin="0"
        aria-valuemax="100"
        class="h-[3px] overflow-hidden rounded-full bg-accented dark:bg-elevated"
      >
        <div
          class="h-full transition-[width] duration-500 motion-reduce:transition-none"
          :class="r.bar"
          :style="{ width: `${r.pct ?? 0}%` }"
        />
      </div>
      <span :class="props.collapsed ? 'text-center' : 'text-end'" aria-hidden="true">{{
        r.pct === undefined ? '–' : `${r.pct}%`
      }}</span>
      <span v-if="!props.collapsed" class="text-end text-muted" aria-hidden="true">{{ r.time }}</span>
    </div>
  </div>
</template>
