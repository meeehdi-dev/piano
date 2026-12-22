<script setup lang="ts">
import type { GitBranch } from '#shared/types/project'

// `onDone` is a prop, not an emit: Vue drops an emit when the popover closed during the switch.
const props = defineProps<{ cwd: string; onDone: (ok: boolean) => void }>()
const fl = lazyFetch<GitBranch[]>('/api/git-status/branches', () => ({ cwd: props.cwd }))
const others = computed(() => fl.data.value?.filter((b) => !b.current))
void fl.load()

const toast = useToast()
const busy = ref(false)
async function switchTo(branch: string) {
  busy.value = true
  let ok = false
  try {
    await $fetch('/api/git-status/switch', { method: 'POST', body: { cwd: props.cwd, branch } })
    ok = true
  } catch (e) {
    toast.add({ title: apiError(e, 'Could not switch branch.').message, color: 'error' })
    void fl.load()
  } finally {
    busy.value = false
  }
  props.onDone(ok)
}
</script>

<template>
  <p v-if="fl.failed.value" class="p-1 text-error" role="alert">Couldn't load branches.</p>
  <p v-else-if="fl.loading.value && !others" class="p-1 text-muted">Loading…</p>
  <p v-else-if="others && !others.length" class="p-1 text-muted">No other branches.</p>
  <ul v-else-if="others" class="flex flex-col">
    <li v-for="b in others" :key="b.name">
      <button
        type="button"
        class="flex w-full cursor-pointer items-center gap-2 rounded-sm p-1 text-start hover:bg-elevated disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
        :title="b.name"
        :disabled="busy || b.worktree"
        @click="switchTo(b.name)"
      >
        <span class="min-w-0 flex-1 truncate">{{ b.name }}</span>
        <span v-if="b.worktree" class="shrink-0 text-muted">in worktree</span>
      </button>
    </li>
  </ul>
</template>
