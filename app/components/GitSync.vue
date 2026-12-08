<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'
import type { GitStat } from '#shared/types/project'

const props = defineProps<{ stat?: GitStat; cwd: string; branch?: string; iconOnly?: boolean; chat?: ChatSummary }>()
const { askCloseWorktree } = useChatMenu()
const { refreshGit } = useProjects()
const toast = useToast()
const open = ref(false)
const busy = ref(false)
const error = ref('')

const behind = computed(() => props.stat?.behind ?? 0)
const ahead = computed(() => props.stat?.ahead ?? 0)
const merged = computed(() => !!props.stat?.merged)
const closeBlock = computed(() => !merged.value ? `Not merged into ${props.chat?.repo?.split('/').filter(Boolean).pop() ?? 'main'}` : props.stat?.files ? 'Has uncommitted changes' : '')
const askClose = () => { open.value = false; if (props.chat) askCloseWorktree(props.chat) }
const plural = (n: number) => `${n} ${n === 1 ? 'commit' : 'commits'}`
const label = computed(() => {
  const parts = [behind.value && `${behind.value} behind`, ahead.value && `${ahead.value} ahead`].filter(Boolean)
  return `${[props.branch && `branch ${props.branch}${merged.value ? ', merged' : ''}`, ...parts].filter(Boolean).join(', ')} of upstream. Sync`
})
const pill = 'min-w-0 shrink-999 rounded-md bg-(--ui-bg-base) px-1.5 py-0.5 text-xs tabular-nums text-muted'
const summary = computed(() => {
  const pull = `pull ${plural(behind.value)} (rebase)`
  const push = `push ${ahead.value}`
  const t = behind.value && ahead.value ? `${pull} and ${push} to` : behind.value ? `${pull} from` : `push ${plural(ahead.value)} to`
  return `${t[0]!.toUpperCase()}${t.slice(1)} upstream?`
})

watch(open, (o) => { if (o) error.value = '' })

async function sync() {
  busy.value = true; error.value = ''
  try {
    const r = await $fetch<{ pulled: number; pushed: number }>('/api/git-status/sync', { method: 'POST', body: { cwd: props.cwd } })
    open.value = false
    toast.add({ title: r.pulled || r.pushed ? `Pulled ${r.pulled}, pushed ${r.pushed}` : 'Already up to date' })
  } catch (e) {
    error.value = apiError(e, 'Sync failed.').message
  } finally {
    busy.value = false
    await refreshGit()
  }
}
</script>

<template>
  <UPopover v-if="behind || ahead || chat" v-model:open="open" :content="{ side: 'right', align: 'start' }" :dismissible="!busy">
    <button type="button" :title="label" :aria-label="label" :class="pill" class="cursor-pointer" @click.stop.prevent>
      <span aria-hidden="true" class="inline-flex max-w-full items-center gap-1">
        <UIcon v-if="branch" name="i-lucide-git-branch" class="size-3 shrink-0" :class="merged && 'text-primary'" /><span v-if="branch && !iconOnly" class="max-w-24 truncate">{{ branch }}</span>
        <span v-if="behind" class="inline-flex shrink-0 items-center gap-0.5 text-warning"><UIcon name="i-lucide-arrow-down" class="size-3" />{{ behind }}</span>
        <span v-if="ahead" class="inline-flex shrink-0 items-center gap-0.5 text-info"><UIcon name="i-lucide-arrow-up" class="size-3" />{{ ahead }}</span>
      </span>
    </button>
    <template #content>
      <div class="flex max-w-xs flex-col gap-3 p-3 text-sm" @click.stop>
        <div v-if="behind || ahead" class="flex flex-col gap-2">
          <p>{{ summary }}</p>
          <p v-if="error" role="alert" class="text-error">{{ error }}</p>
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="soft" size="sm" :disabled="busy" @click="open = false">Cancel</UButton>
            <UButton color="primary" size="sm" :loading="busy" @click="sync">Sync</UButton>
          </div>
        </div>
        <div v-if="chat" class="flex flex-col gap-2">
          <p v-if="closeBlock" class="text-muted">{{ closeBlock }}</p>
          <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-git-branch-minus" :disabled="!!closeBlock || busy" @click="askClose">Close worktree…</UButton>
        </div>
      </div>
    </template>
  </UPopover>
  <span v-else-if="branch" :title="`branch ${branch}${merged ? ', merged' : ''}`" :aria-label="`branch ${branch}${merged ? ', merged' : ''}`" :class="pill">
    <span aria-hidden="true" class="inline-flex max-w-full items-center gap-1"><UIcon name="i-lucide-git-branch" class="size-3 shrink-0" :class="merged && 'text-primary'" /><span v-if="!iconOnly" class="max-w-24 truncate">{{ branch }}</span></span>
  </span>
</template>
