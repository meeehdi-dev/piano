<script setup lang="ts">
/** `instant`: a shell that moved here with the page, so the first frame has the gradient (no slide). */
const props = defineProps<{
  title: string
  button: boolean
  pressed: boolean
  running: boolean
  disabled?: boolean
  instant?: boolean
}>()
defineEmits<{ toggle: [] }>()
defineSlots<{ leading: () => unknown }>()
// Each chat is a new page: the first frame shows the header as the last chat left it, then CSS slides to this chat's state.
const headerLit = useState('header-glow', () => false)
const wasLit = headerLit.value // the last chat's page is still mounted
const painted = ref(props.instant)
const glow = computed(() => (painted.value ? props.running : wasLit && !props.running))
watch(glow, (g) => (headerLit.value = g))
onMounted(() => {
  headerLit.value = glow.value // the watcher misses a gradient that is on from the start
  requestAnimationFrame(() => requestAnimationFrame(() => (painted.value = true)))
})
onBeforeUnmount(() => (headerLit.value = false)) // a page without this header follows
</script>

<template>
  <UDashboardNavbar
    :title="title"
    :toggle="{ color: 'neutral', variant: 'ghost' }"
    class="tool-glow"
    :class="!glow && 'tool-glow-off'"
    style="--tool-glow: color-mix(in oklab, var(--ui-text-highlighted) 14%, transparent)"
  >
    <template #leading>
      <slot name="leading" />
    </template>
    <template v-if="button" #right>
      <UButton
        icon="i-lucide-square-terminal"
        color="neutral"
        variant="ghost"
        :class="pressed && 'bg-primary/20 hover:bg-primary/20'"
        :aria-pressed="pressed"
        :disabled="disabled"
        :aria-label="running ? 'Terminal (running)' : 'Terminal'"
        @click="$emit('toggle')"
      />
    </template>
  </UDashboardNavbar>
</template>
