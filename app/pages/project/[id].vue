<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'
import type { Project } from '#shared/types/project'

const route = useRoute()
const id = computed(() => String(route.params.id))
const toast = useToast()
const { projects, refresh: refreshProjects } = useProjects()
const { projectItems, openRepoPicker } = useRowActions()
const { create } = useChats()
const { guard } = useTrust()
const { defaultModel, load } = useModels()
await load()

const { data: project, error, refresh } = await useAsyncData(() => `project-${id.value}`, () => $fetch<Project>(`/api/projects/${id.value}`), { watch: [id] })
const notFound = computed(() => (error.value as { statusCode?: number } | undefined)?.statusCode === 404)
useHead(() => ({ title: project.value ? `${project.value.name} · piano` : 'piano' }))

const chats = ref<ChatSummary[]>([])
const loadChats = async () => { chats.value = await $fetch<ChatSummary[]>('/api/chats', { query: { project: id.value } }).catch(() => chats.value) }
usePoll(loadChats, 4000)
watch(id, () => { chats.value = []; void loadChats() })

const fail = (e: unknown, fallback: string) => {
  const m = apiError(e, fallback)
  if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
}

// --- repos
const repoPath = ref('')
const addingRepo = ref(false)
const addRepo = async () => {
  const path = repoPath.value.trim()
  if (!path || addingRepo.value) return
  addingRepo.value = true
  try {
    await $fetch(`/api/projects/${id.value}/repos`, { method: 'POST', body: { path } })
    repoPath.value = ''
    await Promise.all([refreshProjects(), refresh()]) // refreshProjects swallows errors; the watcher covers external changes
  } catch (e) { fail(e, 'Could not add the repo.') } finally { addingRepo.value = false }
}
const removeRepo = async (path: string) => {
  try {
    await $fetch(`/api/projects/${id.value}/repos`, { method: 'DELETE', query: { path } })
    await Promise.all([refreshProjects(), refresh()])
  } catch (e) { fail(e, 'Could not remove the repo.') }
}

// --- new chat
const cwdItems = computed(() => project.value?.repos.map(r => ({ label: r.name, description: r.path, value: r.path })) ?? [])
const cwd = ref('')
const wanted = ref(typeof route.query.cwd === 'string' ? route.query.cwd : '') // applied once the repos have loaded
watch(() => route.query.cwd, (q) => { wanted.value = typeof q === 'string' ? q : '' })
watchEffect(() => {
  const items = cwdItems.value
  if (!items.length) return
  // A ?cwd= that matches no repo is dropped, so the first-repo default still applies.
  if (wanted.value) { if (items.some(i => i.value === wanted.value)) cwd.value = wanted.value; wanted.value = '' }
  if (!cwd.value || !items.some(i => i.value === cwd.value)) cwd.value = items[0]!.value
})
const model = ref(defaultModel.value)
const text = useDraft(() => cwd.value ? `project:${id.value}:${cwd.value}` : undefined)
const busy = ref(false)
const start = async () => {
  const t = text.value.trim()
  if (!t || !cwd.value || busy.value) return
  busy.value = true
  try {
    const chatId = await guard(() => create(t, model.value, cwd.value))
    if (!chatId) { text.value = ''; busy.value = false; return }
    text.value = '' // removes the stored draft
    await navigateTo(`/chat/${chatId}`)
  } catch (e) { fail(e, 'Could not start the chat. Try again.'); busy.value = false }
}

// Edits/repo adds from the shared dialogs bump updatedAt in the shared list.
watch(() => [id.value, projects.value.find(p => p.id === id.value)?.updatedAt] as const, ([i, t], [oi, ot]) => { if (i === oi && ot !== undefined && t !== ot) void refresh() })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="project?.name ?? (notFound ? 'Not found' : 'Project')" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template #leading>
          <UDashboardSidebarCollapse color="neutral" />
          <UIcon v-if="project" :name="`i-lucide-${project.icon ?? 'folder'}`" class="size-5 shrink-0 text-toned" aria-hidden="true" />
        </template>
        <template v-if="project" #right>
          <UDropdownMenu :items="projectItems(project)" :content="{ align: 'end' }">
            <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" aria-label="Project options" />
          </UDropdownMenu>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="!project" class="grid flex-1 place-items-center text-center">
        <div v-if="notFound" class="space-y-3">
          <h1 class="text-lg font-semibold">Project not found</h1>
          <UButton to="/" label="Back home" icon="i-lucide-house" />
        </div>
        <UButton v-else label="Try again" color="neutral" variant="soft" @click="refresh()" />
      </div>

      <div v-else class="mx-auto w-full max-w-3xl space-y-8">
        <section aria-labelledby="new-chat" class="space-y-2">
          <h2 id="new-chat" class="text-sm font-medium text-muted">New chat</h2>
          <template v-if="cwdItems.length">
            <USelectMenu v-model="cwd" :items="cwdItems" value-key="value" :search-input="false" class="w-full" aria-label="Folder for the chat">
              <template #item-description="{ item }"><span class="truncate">{{ item.description }}</span></template>
            </USelectMenu>
            <ChatComposer v-model="text" v-model:model="model" :status="busy ? 'submitted' : 'ready'" :disabled="busy" @submit="start" />
          </template>
          <p v-else class="text-sm text-muted">Add a repo to start a chat here.</p>
        </section>

        <section aria-labelledby="chats" class="space-y-2">
          <h2 id="chats" class="text-sm font-medium text-muted">Chats</h2>
          <p v-if="!chats.length" class="text-sm text-muted">No chats in this project yet.</p>
          <ul>
            <li v-for="c in chats" :key="c.id"><ChatRow :chat="c" :on-done="loadChats" /></li>
          </ul>
        </section>

        <section aria-labelledby="repos" class="space-y-3">
          <h2 id="repos" class="text-sm font-medium text-muted">Repos</h2>
          <p v-if="!project.repos.length" class="text-sm text-muted">No repos yet.</p>
          <article v-for="r in project.repos" :key="r.path" class="rounded-lg bg-(--ui-bg-base) p-3">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <h3 class="truncate text-sm font-medium text-highlighted">{{ r.name }}</h3>
                <p class="truncate text-xs text-muted">{{ r.path }}</p>
              </div>
              <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="`Remove ${r.name}`" @click="removeRepo(r.path)" />
            </div>
          </article>

          <form class="space-y-2" @submit.prevent="addRepo()">
            <div class="flex gap-2">
              <UInput v-model="repoPath" placeholder="/absolute/path/to/repo" aria-label="Repo path" class="flex-1" autocomplete="off" spellcheck="false" />
              <UButton type="submit" label="Add repo" icon="i-lucide-plus" :loading="addingRepo" :disabled="!repoPath.trim()" />
              <UButton label="Browse…" icon="i-lucide-folder-search" color="neutral" variant="soft" @click="openRepoPicker(project)" />
            </div>
          </form>
        </section>

      </div>
    </template>
  </UDashboardPanel>
</template>
