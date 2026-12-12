<script setup lang="ts">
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
    return w ? { cwd: w.cwd, model: null, name: w.branch, icon: 'i-lucide-git-branch' } : undefined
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
const LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
/** An agent's `provider/modelId[:thinking]` presets the picker; other targets use pi's default. */
const presetOf = (s: string | null | undefined) => {
  const i = s?.indexOf('/') ?? -1
  if (!s || i < 1) return undefined
  const c = s.lastIndexOf(':'),
    lvl = c > i ? s.slice(c + 1) : ''
  const hasLvl = LEVELS.has(lvl)
  return {
    provider: s.slice(0, i),
    modelId: s.slice(i + 1, hasLvl ? c : undefined),
    ...(hasLvl ? { thinkingLevel: lvl } : {}),
  }
}
watch(
  () => target.value?.model,
  (m) => {
    model.value = presetOf(m) ?? defaultModel.value
  },
  { immediate: true },
)
const text = useDraft(() => `new:${cwd.value ?? ''}`)
const busy = ref(false)
const error = ref('')
const hour = new Date().getHours()
const greeting = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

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
      <UDashboardNavbar :title="target?.name ?? 'piano'" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template #leading>
          <UIcon
            :name="target?.icon ?? 'i-lucide-message-square'"
            class="size-5 shrink-0 text-toned"
            aria-hidden="true"
          />
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div class="flex w-full max-w-2xl flex-col items-center gap-6 text-center">
        <span class="grid size-11 place-items-center rounded-xl bg-primary text-inverted"
          ><UIcon name="i-lucide-piano" class="size-6"
        /></span>
        <div>
          <p v-if="notFound" class="text-sm text-error" role="alert">Worktree not found</p>
          <p v-else-if="!target" class="text-sm text-muted">{{ greeting }}</p>
          <p v-else class="flex items-center justify-center gap-1.5 text-sm text-muted">
            <span class="sr-only">New chat in </span>
            <UIcon :name="target.icon" aria-hidden="true" />{{ target.name }}
          </p>
          <h1 class="text-2xl font-semibold">What are we working on?</h1>
        </div>
        <ChatComposer
          v-model="text"
          v-model:model="model"
          class="text-left"
          :status="busy ? 'submitted' : 'ready'"
          :disabled="busy || notFound"
          :error="error"
          @submit="start()"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
