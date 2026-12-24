<script setup lang="ts">
import { renderMermaid } from '~/utils/mermaid'

const props = defineProps<{ code: string }>()
const id = useId()
const svg = shallowRef<string>()
let seq = 0

watch(
  () => props.code,
  async (code) => {
    const n = ++seq
    svg.value = undefined
    const out = await renderMermaid(code, id)
    if (n === seq) svg.value = out
  },
  { immediate: true },
)
onBeforeUnmount(() => seq++)
</script>

<template>
  <!-- v-html: only Mermaid's strict-mode output -->
  <div v-if="svg" role="figure" aria-label="Diagram" tabindex="0" class="max-w-full overflow-x-auto" v-html="svg" />
  <slot v-else />
</template>
