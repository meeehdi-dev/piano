<script setup lang="ts">
import { findPaths } from '#shared/utils/filePaths'

const props = defineProps<{ text: string }>()
const pieces = computed(() => {
  const out: { text: string; path?: string; line?: number; lineEnd?: number }[] = []
  let at = 0
  for (const f of findPaths(props.text)) {
    if (f.start > at) out.push({ text: props.text.slice(at, f.start) })
    out.push({ text: props.text.slice(f.start, f.end), path: f.path, line: f.line, lineEnd: f.lineEnd })
    at = f.end
  }
  if (at < props.text.length) out.push({ text: props.text.slice(at) })
  return out
})
</script>

<template>
  <template v-for="(p, i) in pieces" :key="i"
    ><ChatFileLink v-if="p.path" :path="p.path" :line="p.line" :line-end="p.lineEnd">{{ p.text }}</ChatFileLink
    ><template v-else>{{ p.text }}</template></template
  >
</template>
