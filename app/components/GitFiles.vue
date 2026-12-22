<script setup lang="ts">
import type { GitFileStat } from '#shared/types/project'
import { unifiedRows, type DiffRow } from '~/utils/diffRows'

const props = defineProps<{ cwd: string; sha?: string }>()
const fl = lazyFetch<GitFileStat[]>('/api/git-status/files', () => ({ cwd: props.cwd, sha: props.sha }))
const files = fl.data
void fl.load()

const diff = ref<{ path: string; rows?: DiffRow[]; failed?: boolean }>()
async function loadDiff(open: boolean, path: string) {
  if (!open) return
  diff.value = { path }
  try {
    const r = await $fetch<{ diff: string }>('/api/git-status/diff', {
      query: { cwd: props.cwd, sha: props.sha, path },
    })
    if (diff.value?.path === path) diff.value = { path, rows: unifiedRows(r.diff) }
  } catch {
    if (diff.value?.path === path) diff.value = { path, failed: true }
  }
}
const split = (p: string) => {
  const i = p.lastIndexOf('/')
  return { dir: p.slice(0, i + 1), name: p.slice(i + 1) }
}
</script>

<template>
  <p v-if="fl.failed.value" class="p-1 text-error" role="alert">Couldn't load changed files.</p>
  <p v-else-if="fl.loading.value && !files" class="p-1 text-muted">Loading…</p>
  <p v-else-if="files && !files.length" class="p-1 text-muted">No changes.</p>
  <ul v-else-if="files" class="flex flex-col">
    <li v-for="f in files" :key="f.path">
      <UPopover :content="{ side: 'right', align: 'start', alignOffset: -8 }" @update:open="loadDiff($event, f.path)">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2 rounded-sm p-1 text-start hover:bg-elevated data-[state=open]:bg-elevated"
          :title="f.path"
        >
          <span class="min-w-0 flex-1 truncate" dir="rtl">
            <bdi
              ><span class="text-muted">{{ split(f.path).dir }}</span
              ><span class="font-medium text-highlighted">{{ split(f.path).name }}</span></bdi
            >
          </span>
          <span v-if="f.untracked" class="shrink-0 text-muted">untracked</span>
          <span v-else-if="f.binary" class="shrink-0 text-muted">binary</span>
          <span v-else class="inline-flex shrink-0 gap-1 tabular-nums">
            <span v-if="f.added" class="text-success">+{{ f.added }}</span>
            <span v-if="f.removed" class="text-error">−{{ f.removed }}</span>
          </span>
        </button>
        <template #content>
          <div
            class="max-h-(--reka-popover-content-available-height) w-[min(48rem,90vw)] overflow-auto p-2 text-xs"
            @click.stop
          >
            <p v-if="diff?.failed" class="p-1 text-error" role="alert">Couldn't load the diff.</p>
            <p v-else-if="!diff?.rows" class="p-1 text-muted">Loading…</p>
            <p v-else-if="!diff.rows.length" class="p-1 text-muted">No text diff.</p>
            <div v-else class="pt-1">
              <ChatToolBlocks :blocks="[{ kind: 'diff', label: f.path, rows: diff.rows }]" />
            </div>
          </div>
        </template>
      </UPopover>
    </li>
  </ul>
</template>
