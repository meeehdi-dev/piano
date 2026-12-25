<script setup lang="ts">
import { DETACHED } from '#shared/types/project'
const { create } = useChats()
const { guard } = useTrust()
const { defaultModel, load } = useModels()
await load()
const model = ref(defaultModel.value)
const route = useRoute()
const { projects, worktrees, refreshWorktrees } = useProjects()
const { agents } = useAgents()
const target = computed(() => {
  const q = (v: unknown) => (typeof v === 'string' ? v : '')
  const pid = q(route.query.project),
    aid = q(route.query.agent),
    wid = q(route.query.worktree)
  if (wid) {
    const w = worktrees.value.find((w) => w.cwd === wid && !w.missing)
    return w
      ? {
          cwd: w.cwd,
          model: null,
          name: w.branch === DETACHED ? w.sha || 'detached' : w.branch,
          recipient: projects.value.find((p) => p.path === w.project)?.name,
          icon: 'i-lucide-git-branch',
        }
      : undefined
  }
  const side = agents.value.filter(isSidebarAgent)
  const a = aid ? agents.value.find((a) => a.id === aid) : pid ? undefined : side[0] // no target: the first agent
  if (a) return { cwd: a.folder, model: a.model, name: a.name, icon: `i-lucide-${a.icon ?? 'bot'}` }
  const p = pid ? projects.value.find((p) => p.path === pid) : undefined
  return p
    ? { cwd: p.path, model: null, name: p.name, icon: `i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}` }
    : undefined
})
const cwd = computed(() => target.value?.cwd)
// A `?worktree=` that is not (yet) known never falls back to the default cwd.
const wantedWt = computed(() => (typeof route.query.worktree === 'string' ? route.query.worktree : ''))
const notFound = computed(() => !!wantedWt.value && !target.value)
watch(
  wantedWt,
  (w) => {
    if (w && !worktrees.value.some((x) => x.cwd === w && !x.missing)) void refreshWorktrees()
  },
  { immediate: true },
)
// An agent's `provider/modelId[:thinking]` presets the picker; other targets use pi's default.
watch(
  () => target.value?.model,
  (m) => {
    model.value = parseModelRef(m) ?? defaultModel.value
  },
  { immediate: true },
)
const text = useDraft(() => `new:${cwd.value ?? ''}`)
const busy = ref(false)
const error = ref('')

// --- terminal: the shell of the selected folder, over the composer; the first message takes it along
const toast = useToast()
const { folders, refresh: refreshFolders, mark: markFolder } = useTerminalFolders()
usePoll(refreshFolders, 4000)
const terminal = ref(false)
// Held while sending: a takeover must not slide the gradient off before the chat page is there.
const shellRuns = computed<boolean>((prev) => (busy.value ? !!prev : !!cwd.value && folders.value.includes(cwd.value)))
watch(cwd, () => (terminal.value = false))
const composer = useTemplateRef<{ focus: () => void }>('composer')
const showComposer = async () => {
  terminal.value = false
  await nextTick() // the composer is inert until then
  composer.value?.focus()
}
const toggleTerminal = () => {
  if (!terminal.value) return void (terminal.value = true)
  void showComposer()
  void refreshFolders() // the shell may have started just before it was hidden
}
const shellEnded = (message?: string) => {
  markFolder(cwd.value!, false)
  if (message) toast.add({ title: message, color: 'error', ui: { title: 'whitespace-pre-wrap' } })
  void showComposer()
}

const start = async () => {
  const t = normalizeMessage(text.value)
  if (busy.value || !t || notFound.value) return
  busy.value = true
  error.value = ''
  try {
    const chatId = await guard(() => create(t, model.value, cwd.value))
    if (!chatId) {
      text.value = ''
      busy.value = false
      return
    }
    text.value = '' // removes the stored draft
    await navigateTo(`/chat/${chatId}`)
  } catch (e) {
    const m = apiError(e, 'Could not start the chat. Try again.')
    error.value = m.code === 'cancelled' ? '' : m.message
    busy.value = false
  }
}
</script>

<template>
  <UDashboardPanel :ui="{ body: 'items-center justify-center' }">
    <template #header>
      <ChatHeader
        :title="target?.name ?? 'piano'"
        :button="!!cwd"
        :pressed="terminal"
        :running="shellRuns"
        :disabled="busy"
        @toggle="toggleTerminal"
      >
        <template #leading>
          <UIcon
            :name="target?.icon ?? 'i-lucide-message-square'"
            class="size-5 shrink-0 text-toned"
            aria-hidden="true"
          />
        </template>
      </ChatHeader>
    </template>
    <template #body>
      <ChatComposer
        ref="composer"
        v-model="text"
        v-model:model="model"
        class="max-w-2xl"
        :inert="terminal"
        :name="target?.recipient ?? target?.name"
        :status="busy ? 'submitted' : 'ready'"
        :disabled="busy || notFound"
        :error="notFound ? 'Worktree not found' : error"
        @submit="start()"
      />
    </template>
    <template v-if="terminal && cwd" #footer>
      <LazyChatTerminal :key="cwd" :chat="cwd" @running="markFolder(cwd, true)" @exit="shellEnded" />
    </template>
  </UDashboardPanel>
</template>
