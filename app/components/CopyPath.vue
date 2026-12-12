<script setup lang="ts">
// One-line path (start elided so the end stays visible); click copies the full path.
// `dir` shows only the folder, for headers whose title is already the file name.
const { path, dir } = defineProps<{ path: string; dir?: boolean }>()
const shown = computed(() => {
  const p = path.replace(/^\/(Users|home)\/[^/]+/, '~')
  return dir ? p.slice(0, p.lastIndexOf('/') + 1) || p : p
})
const toast = useToast()
const copied = ref(false)
const copy = () =>
  navigator.clipboard.writeText(path).then(
    () => {
      copied.value = true
      setTimeout(() => (copied.value = false), 2000)
    },
    () => toast.add({ title: 'Could not copy the path', color: 'error' }),
  )
</script>

<template>
  <button
    type="button"
    class="flex max-w-full cursor-pointer items-center gap-1.5 font-mono text-xs text-muted hover:text-default"
    :title="path"
    :aria-label="copied ? 'Path copied' : `Copy path ${path}`"
    @click="copy"
  >
    <!-- rtl + bdi: the ellipsis lands at the start, the text itself reads normally -->
    <span class="truncate [direction:rtl]"><bdi>{{ shown }}</bdi></span>
    <UIcon :name="copied ? 'i-lucide-copy-check' : 'i-lucide-copy'" class="size-3.5 shrink-0" />
  </button>
</template>
