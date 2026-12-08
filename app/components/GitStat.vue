<script setup lang="ts">
import type { GitFileStat, GitStat } from '#shared/types/project'

const props = defineProps<{ stat?: GitStat; cwd: string }>()
const tip = computed(() => {
  const s = props.stat
  if (!s) return ''
  const un = s.untracked ? ` (${s.untracked} untracked, lines not counted)` : ''
  return `${s.files} ${s.files === 1 ? 'file' : 'files'} changed vs HEAD${un} · ${s.added} added, ${s.removed} removed`
})

const files = ref<GitFileStat[]>()
const loading = ref(false)
const failed = ref(false)
let seq = 0
async function load(open: boolean) {
  if (!open) return
  const mine = ++seq
  loading.value = true; failed.value = false
  try {
    const r = await $fetch<GitFileStat[]>('/api/git-status/files', { query: { cwd: props.cwd } })
    if (mine === seq) files.value = r
  } catch {
    if (mine === seq) { failed.value = true; files.value = undefined }
  } finally {
    if (mine === seq) loading.value = false
  }
}
const split = (p: string) => { const i = p.lastIndexOf('/'); return { dir: p.slice(0, i + 1), name: p.slice(i + 1) } }
</script>

<template>
  <UPopover v-if="stat && stat.files > 0" :content="{ side: 'right', align: 'start' }" @update:open="load">
    <button
      type="button"
      :title="tip"
      :aria-label="tip"
      class="shrink-0 cursor-pointer rounded-md bg-(--ui-bg-base) px-1.5 py-0.5 text-xs tabular-nums text-muted"
      @click.stop.prevent
    >
      <span aria-hidden="true" class="inline-flex items-center gap-1">
        <span class="inline-flex items-center gap-0.5"><UIcon name="i-lucide-file" class="size-3" />{{ stat.files }}</span>
        <span v-if="stat.added" class="text-success">+{{ stat.added }}</span>
        <span v-if="stat.removed" class="text-error">−{{ stat.removed }}</span>
      </span>
    </button>
    <template #content>
      <div class="max-h-[60dvh] w-80 max-w-sm overflow-y-auto p-1 text-xs" @click.stop>
        <p v-if="failed" class="p-2 text-error" role="alert">Couldn't load changed files.</p>
        <p v-else-if="loading && !files" class="p-2 text-muted">Loading…</p>
        <p v-else-if="files && !files.length" class="p-2 text-muted">No changes.</p>
        <ul v-else-if="files" class="flex flex-col">
          <li v-for="f in files" :key="f.path" class="flex items-center gap-4 rounded-md px-2 py-1" :title="f.path">
            <span class="min-w-0 flex-1 truncate" dir="rtl">
              <bdi><span class="text-muted">{{ split(f.path).dir }}</span><span class="font-medium text-highlighted">{{ split(f.path).name }}</span></bdi>
            </span>
            <span v-if="f.untracked" class="shrink-0 text-muted">untracked</span>
            <span v-else-if="f.binary" class="shrink-0 text-muted">binary</span>
            <span v-else class="inline-flex shrink-0 gap-1 tabular-nums">
              <span v-if="f.added" class="text-success">+{{ f.added }}</span>
              <span v-if="f.removed" class="text-error">−{{ f.removed }}</span>
            </span>
          </li>
        </ul>
      </div>
    </template>
  </UPopover>
</template>
