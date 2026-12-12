<script lang="ts">
// One shared clock for every timestamp; client-only app (ssr: false).
const now = ref(Date.now())
setInterval(() => (now.value = Date.now()), 30_000)
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
]
</script>

<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const props = defineProps<{ at: number }>()
const relative = computed(() => {
  const s = (props.at - now.value) / 1000
  const [unit, size] = units.find(([, n]) => Math.abs(s) >= n) ?? []
  return unit ? rtf.format(Math.round(s / size!), unit) : 'just now'
})
const date = computed(() => new Date(props.at))
</script>

<template>
  <UTooltip :text="date.toLocaleString()">
    <time class="text-xs text-muted tabular-nums" :datetime="date.toISOString()" v-bind="$attrs">{{ relative }}</time>
  </UTooltip>
</template>
