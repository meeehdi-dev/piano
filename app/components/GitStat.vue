<script setup lang="ts">
import type { GitCommit, GitFileStat, GitStat } from '#shared/types/project'
import { unifiedRows, type DiffRow } from '~/utils/diffRows'

const props = defineProps<{ stat?: GitStat; cwd: string; branch?: string; worktree?: boolean }>()
const s = computed(() => props.stat)
const sync = computed(() => !!(s.value?.ahead || s.value?.behind))
const show = computed(() => !!(props.branch || s.value?.files || sync.value))
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const tip = computed(() => {
  const v = s.value
  const parts = [props.branch && `branch ${props.branch}${v?.merged ? ', merged' : ''}`]
  if (v?.behind) parts.push(`${v.behind} behind`)
  if (v?.ahead) parts.push(`${v.ahead} ahead`)
  if (v?.files)
    parts.push(
      `${plural(v.files, 'file')} changed vs HEAD${v.untracked ? ` (${v.untracked} untracked, lines not counted)` : ''} · ${v.added} added, ${v.removed} removed`,
    )
  return parts.filter(Boolean).join(', ')
})

function lazy<T>(url: string, want: () => boolean) {
  const data = shallowRef<T>()
  const loading = ref(false)
  const failed = ref(false)
  let seq = 0
  async function load() {
    if (!want()) return
    const mine = ++seq
    loading.value = true
    failed.value = false
    try {
      const r = await $fetch<T>(url, { query: { cwd: props.cwd } })
      if (mine === seq) data.value = r
    } catch {
      if (mine === seq) {
        failed.value = true
        data.value = undefined
      }
    } finally {
      if (mine === seq) loading.value = false
    }
  }
  return { data, loading, failed, load }
}
const wantCommits = computed(() => !!props.worktree || !!s.value?.ahead)
const fl = lazy<GitFileStat[]>('/api/git-status/files', () => !!s.value?.files)
const c = lazy<GitCommit[]>('/api/git-status/commits', () => wantCommits.value)
const files = fl.data
const commits = c.data
function load(open: boolean) {
  if (!open) return
  void fl.load()
  void c.load()
}
const diff = ref<{ path: string; rows?: DiffRow[]; failed?: boolean }>()
async function loadDiff(open: boolean, path: string) {
  if (!open) return
  diff.value = { path }
  try {
    const r = await $fetch<{ diff: string }>('/api/git-status/diff', { query: { cwd: props.cwd, path } })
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
  <UPopover v-if="show" :content="{ side: 'right', align: 'start' }" @update:open="load">
    <button
      type="button"
      :title="tip"
      :aria-label="tip"
      class="inline-flex h-5 min-w-0 cursor-pointer items-center rounded-md bg-(--ui-bg-base) px-1.5 text-xs tabular-nums text-muted shrink-999"
      @click.stop.prevent
    >
      <span aria-hidden="true" class="inline-flex min-w-0 max-w-full items-center gap-1">
        <template v-if="branch"
          ><UIcon name="i-lucide-git-branch" class="size-3 shrink-0" :class="s?.merged && 'text-primary'" /><span
            class="max-w-24 truncate"
            >{{ branch }}</span
          ></template
        >
        <USeparator v-if="branch && sync" orientation="vertical" class="mx-0.5 h-3" />
        <template v-if="sync">
          <span v-if="s?.behind" class="inline-flex shrink-0 items-center gap-1 text-warning"
            ><UIcon name="i-lucide-arrow-down" class="size-3" />{{ s.behind }}</span
          >
          <span v-if="s?.ahead" class="inline-flex shrink-0 items-center gap-1 text-info"
            ><UIcon name="i-lucide-arrow-up" class="size-3" />{{ s.ahead }}</span
          >
        </template>
        <USeparator v-if="(branch || sync) && s?.files" orientation="vertical" class="mx-0.5 h-3" />
        <template v-if="s?.files">
          <span class="inline-flex shrink-0 items-center gap-1"
            ><UIcon name="i-lucide-file" class="size-3" />{{ s.files }}</span
          >
          <span v-if="s.added" class="shrink-0 text-success">+{{ s.added }}</span>
          <span v-if="s.removed" class="shrink-0 text-error">−{{ s.removed }}</span>
        </template>
      </span>
    </button>
    <template #content>
      <div class="flex max-h-[60dvh] w-80 max-w-sm flex-col gap-2 overflow-y-auto p-2 text-xs" @click.stop>
        <p v-if="branch" class="flex items-start gap-1.5 px-1 break-all">
          <UIcon
            name="i-lucide-git-branch"
            class="mt-0.5 size-3 shrink-0"
            :class="s?.merged && 'text-primary'"
            aria-hidden="true"
          />
          <span
            ><span class="font-medium text-highlighted">{{ branch }}</span
            ><span v-if="s?.merged" class="text-primary"> · merged</span></span
          >
        </p>
        <USeparator v-if="branch && sync" />
        <p v-if="sync" class="flex gap-3 px-1">
          <span v-if="s?.behind" class="inline-flex items-center gap-1 text-warning"
            ><UIcon name="i-lucide-arrow-down" class="size-3" aria-hidden="true" />{{ plural(s.behind, 'commit') }}
            behind</span
          >
          <span v-if="s?.ahead" class="inline-flex items-center gap-1 text-info"
            ><UIcon name="i-lucide-arrow-up" class="size-3" aria-hidden="true" />{{ plural(s.ahead, 'commit') }}
            ahead</span
          >
        </p>
        <template v-if="wantCommits">
          <p class="px-1 text-muted">{{ worktree ? 'Not on main' : 'Unpushed' }}</p>
          <p v-if="c.failed.value" class="px-1 text-error" role="alert">Couldn't load commits.</p>
          <p v-else-if="c.loading.value && !commits" class="px-1 text-muted">Loading…</p>
          <p v-else-if="commits && !commits.length" class="px-1 text-muted">No commits.</p>
          <ul v-else-if="commits" class="flex flex-col">
            <li
              v-for="k in commits"
              :key="k.sha"
              class="flex items-center gap-4 rounded-sm px-1 py-0.5"
              :title="k.author"
            >
              <span class="shrink-0 font-mono text-muted">{{ k.sha.slice(0, 7) }}</span>
              <span class="min-w-0 flex-1 truncate">{{ k.subject }}</span>
              <ChatTime :at="k.at" class="shrink-0" />
            </li>
            <li v-if="!worktree && s?.ahead && s.ahead - commits.length > 0" class="px-1 py-0.5 text-muted">
              +{{ s.ahead - commits.length }} more
            </li>
          </ul>
        </template>
        <USeparator v-if="(branch || sync) && s?.files" />
        <template v-if="s?.files">
          <p v-if="fl.failed.value" class="px-1 text-error" role="alert">Couldn't load changed files.</p>
          <p v-else-if="fl.loading.value && !files" class="px-1 text-muted">Loading…</p>
          <p v-else-if="files && !files.length" class="px-1 text-muted">No changes.</p>
          <ul v-else-if="files" class="flex flex-col">
            <li v-for="f in files" :key="f.path">
              <UPopover :content="{ side: 'right', align: 'start' }" @update:open="loadDiff($event, f.path)">
                <button
                  type="button"
                  class="flex w-full cursor-pointer items-center gap-4 rounded-sm px-1 py-0.5 text-start hover:bg-elevated"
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
                  <div class="max-h-[70dvh] w-[min(48rem,90vw)] overflow-auto p-2 text-xs" @click.stop>
                    <p v-if="diff?.failed" class="px-1 text-error" role="alert">Couldn't load the diff.</p>
                    <p v-else-if="!diff?.rows" class="px-1 text-muted">Loading…</p>
                    <p v-else-if="!diff.rows.length" class="px-1 text-muted">No text diff.</p>
                    <ChatToolBlocks v-else :blocks="[{ kind: 'diff', label: f.path, rows: diff.rows }]" />
                  </div>
                </template>
              </UPopover>
            </li>
          </ul>
        </template>
      </div>
    </template>
  </UPopover>
</template>
