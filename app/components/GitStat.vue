<script setup lang="ts">
import type { GitStat } from '#shared/types/project'

const props = defineProps<{ stat?: GitStat; branch?: string; iconOnly?: boolean }>()
const s = computed(() => props.stat)
const sync = computed(() => !!(s.value?.ahead || s.value?.behind))
const show = computed(() => !!(props.branch || s.value?.files || sync.value))
const tip = computed(() => {
  const v = s.value
  const parts = [props.branch && `branch ${props.branch}${v?.merged ? ', merged' : ''}`]
  if (v?.behind) parts.push(`${v.behind} behind`)
  if (v?.ahead) parts.push(`${v.ahead} ahead`)
  if (v?.files) parts.push(`${v.files} ${v.files === 1 ? 'file' : 'files'} changed vs HEAD${v.untracked ? ` (${v.untracked} untracked, lines not counted)` : ''} · ${v.added} added, ${v.removed} removed`)
  return parts.filter(Boolean).join(', ')
})
</script>

<template>
  <span v-if="show" :title="tip" :aria-label="tip" class="min-w-0 shrink-999 rounded-md bg-(--ui-bg-base) px-1.5 py-0.5 text-xs tabular-nums text-muted">
    <span aria-hidden="true" class="inline-flex max-w-full items-center gap-1">
      <template v-if="branch"><UIcon name="i-lucide-git-branch" class="size-3 shrink-0" :class="s?.merged && 'text-primary'" /><span v-if="!iconOnly" class="max-w-24 truncate">{{ branch }}</span></template>
      <USeparator v-if="branch && sync" orientation="vertical" class="mx-0.5 h-3" />
      <template v-if="sync">
        <span v-if="s?.behind" class="inline-flex shrink-0 items-center gap-0.5 text-warning"><UIcon name="i-lucide-arrow-down" class="size-3" />{{ s.behind }}</span>
        <span v-if="s?.ahead" class="inline-flex shrink-0 items-center gap-0.5 text-info"><UIcon name="i-lucide-arrow-up" class="size-3" />{{ s.ahead }}</span>
      </template>
      <USeparator v-if="(branch || sync) && s?.files" orientation="vertical" class="mx-0.5 h-3" />
      <template v-if="s?.files">
        <span class="inline-flex shrink-0 items-center gap-0.5"><UIcon name="i-lucide-file" class="size-3" />{{ s.files }}</span>
        <span v-if="s.added" class="shrink-0 text-success">+{{ s.added }}</span>
        <span v-if="s.removed" class="shrink-0 text-error">−{{ s.removed }}</span>
      </template>
    </span>
  </span>
</template>
