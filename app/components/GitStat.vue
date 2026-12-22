<script setup lang="ts">
import { DETACHED, type GitCommit, type GitStat } from '#shared/types/project'

const props = defineProps<{ stat?: GitStat; cwd: string; branch?: string; worktree?: boolean }>()
const s = computed(() => props.stat)
const sync = computed(() => !!(s.value?.ahead || s.value?.behind))
const show = computed(() => !!(props.branch || s.value?.files || sync.value))
const detached = computed(() => props.branch === DETACHED)
const what = computed(() =>
  detached.value ? `Detached HEAD${s.value?.sha ? ` at ${s.value.sha}` : ''}` : `branch ${props.branch}`,
)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const tip = computed(() => {
  const v = s.value
  const parts = [props.branch && `${what.value}${v?.merged ? ', merged' : ''}`]
  if (v?.ahead) parts.push(`${v.ahead} ahead`)
  if (v?.behind) parts.push(`${v.behind} behind`)
  if (v?.files)
    parts.push(
      `${plural(v.files, 'file')} changed vs HEAD${v.untracked ? ` (${v.untracked} untracked, lines not counted)` : ''} · ${v.added} added, ${v.removed} removed`,
    )
  return parts.filter(Boolean).join(', ')
})

const wantCommits = computed(() => !!props.worktree || !!s.value?.ahead)
const c = lazyFetch<GitCommit[]>(
  '/api/git-status/commits',
  () => ({ cwd: props.cwd }),
  () => wantCommits.value,
)
const b = lazyFetch<GitCommit[]>(
  '/api/git-status/commits',
  () => ({ cwd: props.cwd, behind: '1' }),
  () => !!s.value?.behind,
)
const groups = computed(() => {
  const v = s.value
  const g = []
  if (wantCommits.value) {
    const list = c.data.value
    g.push({
      key: 'ahead',
      icon: 'i-lucide-arrow-up',
      cls: 'text-info',
      note: props.worktree ? 'Not on main' : '',
      op: v?.ahead ? ('push' as const) : undefined,
      list,
      failed: c.failed.value,
      loading: c.loading.value,
      more: !props.worktree && list ? (v?.ahead ?? 0) - list.length : 0,
    })
  }
  if (v?.behind) {
    const list = b.data.value
    g.push({
      key: 'behind',
      icon: 'i-lucide-arrow-down',
      cls: 'text-warning',
      note: '',
      op: 'pull' as const,
      list,
      failed: b.failed.value,
      loading: b.loading.value,
      more: list ? v.behind - list.length : 0,
    })
  }
  return g
})
async function reload() {
  await useProjects().refreshGit()
  await Promise.all([c.load(), b.load()])
}
const toast = useToast()
const busy = ref<'push' | 'pull' | null>(null)
async function run(op: 'push' | 'pull') {
  busy.value = op
  try {
    await $fetch('/api/git-status/sync', { method: 'POST', body: { cwd: props.cwd, op } })
    await reload()
  } catch (e) {
    toast.add({ title: apiError(e, `Could not ${op}.`).message, color: 'error' })
  } finally {
    busy.value = null
  }
}
function switched(ok: boolean, close?: () => void) {
  if (ok) close?.()
  // also after an error: a failed post-checkout hook leaves the branch changed
  void reload()
}
function load(open: boolean) {
  if (!open) return
  void c.load()
  void b.load()
}
</script>

<template>
  <UPopover v-if="show" :content="{ side: 'right', align: 'start' }" @update:open="load">
    <button
      type="button"
      :title="tip"
      :aria-label="tip"
      class="inline-flex h-5 min-w-0 cursor-pointer items-center rounded-md bg-(--ui-bg-base) px-1 py-0.5 text-xs tabular-nums text-muted shrink-999"
      @click.stop.prevent
    >
      <span aria-hidden="true" class="inline-flex min-w-0 max-w-full items-center gap-1">
        <template v-if="branch"
          ><UIcon
            :name="detached ? 'i-lucide-git-commit-horizontal' : 'i-lucide-git-branch'"
            class="size-3 shrink-0"
            :class="s?.merged && 'text-primary'"
          /><span class="max-w-24 truncate">{{ detached ? s?.sha || 'detached' : branch }}</span></template
        >
        <USeparator v-if="branch && sync" orientation="vertical" class="px-0.5 h-3" />
        <template v-if="sync">
          <span v-if="s?.ahead" class="inline-flex shrink-0 items-center gap-1 text-info"
            ><UIcon name="i-lucide-arrow-up" class="size-3" />{{ s.ahead }}</span
          >
          <span v-if="s?.behind" class="inline-flex shrink-0 items-center gap-1 text-warning"
            ><UIcon name="i-lucide-arrow-down" class="size-3" />{{ s.behind }}</span
          >
        </template>
        <USeparator v-if="(branch || sync) && s?.files" orientation="vertical" class="px-0.5 h-3" />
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
        <UPopover
          v-if="branch && !worktree && stat && !stat.files"
          :content="{ side: 'right', align: 'start', alignOffset: -8 }"
        >
          <button
            type="button"
            class="flex w-full cursor-pointer items-start gap-1.5 rounded-sm p-1 text-start break-all hover:bg-elevated data-[state=open]:bg-elevated"
            title="Switch branch"
          >
            <UIcon
              :name="detached ? 'i-lucide-git-commit-horizontal' : 'i-lucide-git-branch'"
              class="mt-0.5 size-3 shrink-0"
              :class="s?.merged && 'text-primary'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1"
              ><span class="font-medium text-highlighted">{{ detached ? what : branch }}</span
              ><span v-if="s?.merged" class="text-primary"> · merged</span></span
            >
            <UIcon name="i-lucide-chevron-right" class="mt-0.5 size-3 shrink-0 text-muted" aria-hidden="true" />
          </button>
          <template #content="{ close }">
            <div
              class="max-h-(--reka-popover-content-available-height) w-64 max-w-sm overflow-y-auto p-2 text-xs"
              @click.stop
            >
              <GitBranches :cwd="cwd" @done="switched($event, close)" />
            </div>
          </template>
        </UPopover>
        <p v-else-if="branch" class="flex items-start gap-1.5 p-1 break-all">
          <UIcon
            :name="detached ? 'i-lucide-git-commit-horizontal' : 'i-lucide-git-branch'"
            class="mt-0.5 size-3 shrink-0"
            :class="s?.merged && 'text-primary'"
            aria-hidden="true"
          />
          <span
            ><span class="font-medium text-highlighted">{{ detached ? what : branch }}</span
            ><span v-if="s?.merged" class="text-primary"> · merged</span></span
          >
        </p>
        <USeparator v-if="branch && groups.length" />
        <div v-for="g in groups" :key="g.key" class="flex flex-col gap-1">
          <UButton
            v-if="g.op"
            variant="ghost"
            size="xs"
            color="neutral"
            block
            class="justify-start gap-1.5 rounded-sm p-1 text-highlighted"
            :ui="{ leadingIcon: `size-3 ${g.cls}` }"
            :icon="g.icon"
            :label="
              g.op === 'push' ? `Push ${plural(s?.ahead ?? 0, 'commit')}` : `Pull ${plural(s?.behind ?? 0, 'commit')}`
            "
            :loading="busy === g.op"
            :disabled="!!busy || (g.op === 'push' && !!s?.behind)"
            :title="g.op === 'push' && s?.behind ? 'Pull first' : undefined"
            @click="run(g.op)"
          />
          <p v-if="g.op === 'push' && s?.behind" class="px-1 text-xs text-muted">Pull first</p>
          <p v-if="g.note" class="p-1 text-muted">{{ g.note }}</p>
          <p v-if="g.failed" class="p-1 text-error" role="alert">Couldn't load commits.</p>
          <p v-else-if="g.loading && !g.list" class="p-1 text-muted">Loading…</p>
          <p v-else-if="g.list && !g.list.length" class="p-1 text-muted">No commits.</p>
          <ul v-else-if="g.list" class="flex flex-col">
            <li v-for="k in g.list" :key="k.sha">
              <UPopover :content="{ side: 'right', align: 'start', alignOffset: -8 }">
                <button
                  type="button"
                  class="flex w-full cursor-pointer items-center gap-2 rounded-sm p-1 text-start hover:bg-elevated data-[state=open]:bg-elevated"
                  :title="k.author"
                >
                  <span class="shrink-0 font-mono text-muted">{{ k.sha.slice(0, 7) }}</span>
                  <span class="min-w-0 flex-1 truncate">{{ k.subject }}</span>
                  <ChatTime :at="k.at" class="shrink-0" />
                </button>
                <template #content>
                  <div
                    class="flex max-h-(--reka-popover-content-available-height) w-80 max-w-sm flex-col gap-2 overflow-y-auto p-2 text-xs"
                    @click.stop
                  >
                    <p class="flex items-start gap-2 p-1 break-all">
                      <span class="shrink-0 font-mono text-muted">{{ k.sha.slice(0, 7) }}</span>
                      <span class="font-medium text-highlighted">{{ k.subject }}</span>
                    </p>
                    <GitFiles :cwd="cwd" :sha="k.sha" />
                  </div>
                </template>
              </UPopover>
            </li>
            <li v-if="g.more > 0" class="p-1 text-muted">+{{ g.more }} more</li>
          </ul>
        </div>
        <USeparator v-if="(branch || groups.length) && s?.files" />
        <GitFiles v-if="s?.files" :cwd="cwd" />
      </div>
    </template>
  </UPopover>
</template>
