<script setup lang="ts">
const { create } = useChats()
const { guard } = useTrust()
const { defaultModel, load } = useModels()
await load()
const model = ref(defaultModel.value)
const route = useRoute()
const { projects } = useProjects()
const { agents } = useAgents()
const target = computed(() => {
  const q = (v: unknown) => typeof v === 'string' ? v : ''
  const repo = q(route.query.cwd), pid = q(route.query.project), aid = q(route.query.agent)
  const a = aid ? agents.value.find(a => a.id === aid) : undefined
  if (a) return { cwd: a.builtin ? undefined : a.cwd, name: a.name, icon: `i-lucide-${a.icon ?? 'bot'}`, repo: undefined }
  if (repo) {
    for (const p of projects.value) { const r = p.repos.find(r => r.path === repo); if (r) return { cwd: repo, name: p.name, icon: `i-lucide-${p.icon ?? 'folder'}`, repo: r.name } }
  }
  const p = pid ? projects.value.find(p => p.id === pid) : undefined
  return p ? { cwd: p.cwd, name: p.name, icon: `i-lucide-${p.icon ?? 'folder'}`, repo: undefined } : undefined
})
const cwd = computed(() => target.value?.cwd)
const text = useDraft(() => `new:${cwd.value ?? ''}`)
const { collapsed: toolsCollapsed, lg, open: toolsOpen, expanded: toolsExpanded, toggle: toggleTools } = useToolsSidebar()
const busy = ref(false)
const error = ref('')
const hour = new Date().getHours()
const greeting = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

const start = async () => {
  const t = normalizeMessage(text.value)
  if (busy.value || !t) return
  busy.value = true
  error.value = ''
  try {
    const chatId = await guard(() => create(t, model.value, cwd.value))
    if (!chatId) { text.value = ''; busy.value = false; return }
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
  <div class="flex min-w-0 flex-1">
  <UDashboardPanel :ui="{ body: ['items-center justify-center', !toolsCollapsed && 'lg:rounded-tr-lg'] }">
    <template #header>
      <UDashboardNavbar :title="target?.repo ?? target?.name ?? 'piano'" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template #leading>
          <UIcon :name="target?.repo ? 'i-lucide-git-branch' : target?.icon ?? 'i-lucide-message-square'" class="size-5 shrink-0 text-toned" aria-hidden="true" />
        </template>
        <template #right><ChatToolsToggle :expanded="toolsExpanded" @click="toggleTools" /></template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div class="flex w-full max-w-2xl flex-col items-center gap-6 text-center">
        <span class="grid size-11 place-items-center rounded-xl bg-primary text-inverted"><UIcon name="i-lucide-piano" class="size-6" /></span>
        <div>
          <p v-if="!target" class="text-sm text-muted">{{ greeting }}</p>
          <p v-else class="flex items-center justify-center gap-1.5 text-sm text-muted">
            <span class="sr-only">New chat in </span>
            <UIcon :name="target.icon" aria-hidden="true" />{{ target.name }}
            <template v-if="target.repo"><span aria-hidden="true">·</span><UIcon name="i-lucide-git-branch" aria-hidden="true" />{{ target.repo }}</template>
          </p>
          <h1 class="text-2xl font-semibold">What are we working on?</h1>
        </div>
        <ChatComposer v-model="text" v-model:model="model" class="text-left" :status="busy ? 'submitted' : 'ready'" :disabled="busy" :error="error" @submit="start()" />
      </div>
    </template>
  </UDashboardPanel>

  <ChatToolsSidebar v-model:open="toolsOpen" :collapsed="toolsCollapsed" :lg="lg">
    <ChatToolsPanel :tools="[]" />
  </ChatToolsSidebar>
  </div>
</template>
