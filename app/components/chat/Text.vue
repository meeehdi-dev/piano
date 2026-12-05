<script setup lang="ts">
// shortcut: no markdown library is installed (@comark/nuxt/@nuxtjs/mdc absent); only ``` fences are formatted, the rest is plain pre-wrapped text. Upgrade by adding @comark/nuxt (needs approval).
const props = defineProps<{ text: string }>()
const blocks = computed(() => {
  const out: { code: boolean; text: string }[] = []
  let last = 0
  for (const m of props.text.matchAll(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g)) {
    if (m.index > last) out.push({ code: false, text: props.text.slice(last, m.index) })
    out.push({ code: true, text: m[1]!.replace(/\n$/, '') })
    last = m.index + m[0].length
  }
  if (last < props.text.length) out.push({ code: false, text: props.text.slice(last) })
  return out
})
</script>

<template>
  <div class="min-w-0 space-y-2 break-words">
    <template v-for="(b, i) in blocks" :key="i">
      <pre v-if="b.code" class="overflow-x-auto rounded-md bg-(--ui-bg-base) p-3 font-mono text-sm"><code>{{ b.text }}</code></pre>
      <p v-else class="whitespace-pre-wrap">{{ b.text.trim() }}</p>
    </template>
  </div>
</template>
