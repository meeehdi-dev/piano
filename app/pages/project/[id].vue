<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'
import type { Project, Worktree } from '#shared/types/project'

const route = useRoute()
const id = computed(() => String(route.params.id))
const toast = useToast()
const { refresh: refreshProjects } = useProjects()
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
const { data: suggestions } = await useAsyncData('repo-suggest', () => $fetch<Array<{ path: string; name: string }>>('/api/repos/suggest').catch(() => []), { default: () => [] })
const known = computed(() => new Set(project.value?.repos.map(r => r.path)))
const suggestItems = computed(() => suggestions.value.filter(s => !known.value.has(s.path)).map(s => ({ label: s.name, description: s.path, value: s.path })))
const addRepo = async (path = repoPath.value) => {
  path = path.trim()
  if (!path || addingRepo.value) return
  addingRepo.value = true
  try {
    const r = await $fetch<{ herdr?: string }>(`/api/projects/${id.value}/repos`, { method: 'POST', body: { path } })
    repoPath.value = ''
    await refresh()
    void refreshProjects()
    if (r?.herdr === 'offline') toast.add({ title: 'Repo added. herdr is offline, so no workspace was created.', color: 'warning' })
  } catch (e) { fail(e, 'Could not add the repo.') } finally { addingRepo.value = false }
}
const removeRepo = async (path: string) => {
  try {
    await $fetch(`/api/projects/${id.value}/repos`, { method: 'DELETE', query: { path } })
    await refresh()
    void refreshProjects()
  } catch (e) { fail(e, 'Could not remove the repo.') }
}

// --- worktrees
const wt = reactive({ repo: '', branch: '', base: 'main' })
const creatingWt = ref(false)
const repoItems = computed(() => project.value?.repos.map(r => ({ label: r.name, value: r.path })) ?? [])
watchEffect(() => { if (!wt.repo && repoItems.value[0]) wt.repo = repoItems.value[0].value })
const createWorktree = async () => {
  if (!wt.repo || !wt.branch.trim() || !wt.base.trim() || creatingWt.value) return
  creatingWt.value = true
  try {
    await $fetch<Worktree>(`/api/projects/${id.value}/worktrees`, { method: 'POST', body: { repo: wt.repo, branch: wt.branch.trim(), base: wt.base.trim() } })
    wt.branch = ''
    await refresh()
  } catch (e) { fail(e, 'Could not create the worktree.') } finally { creatingWt.value = false }
}

// --- new chat
const cwdItems = computed(() => project.value?.repos.flatMap(r => [
  { label: r.name, description: r.path, value: r.path },
  ...r.worktrees.map(w => ({ label: `${r.name} · ${w.branch}`, description: w.path, value: w.path })),
]) ?? [])
const cwd = ref('')
watchEffect(() => { if ((!cwd.value || !cwdItems.value.some(i => i.value === cwd.value)) && cwdItems.value[0]) cwd.value = cwdItems.value[0].value })
const model = ref(defaultModel.value)
const text = ref('')
const busy = ref(false)
const start = async () => {
  const t = text.value.trim()
  if (!t || !cwd.value || busy.value) return
  busy.value = true
  try {
    const chatId = await guard(() => create(t, model.value, cwd.value))
    await navigateTo(`/chat/${chatId}`)
  } catch (e) { fail(e, 'Could not start the chat. Try again.'); busy.value = false }
}

// --- rename / delete
const renaming = ref(false)
const name = ref('')
const rename = async () => {
  const n = name.value.trim()
  renaming.value = false
  if (!n || n === project.value?.name) return
  try {
    await $fetch(`/api/projects/${id.value}`, { method: 'PATCH', body: { name: n } })
    await refresh()
    void refreshProjects()
  } catch (e) { fail(e, 'Could not rename the project.') }
}
const confirmOpen = ref(false)
const removeProject = async () => {
  try {
    await $fetch(`/api/projects/${id.value}`, { method: 'DELETE' })
    confirmOpen.value = false
    await refreshProjects()
    await navigateTo('/')
  } catch (e) { fail(e, 'Could not delete the project.') }
}
const menu = computed(() => [[
  { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => { name.value = project.value?.name ?? ''; renaming.value = true } },
  { label: 'Delete project', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => { confirmOpen.value = true } },
]])
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar icon="i-lucide-folder" :title="project?.name ?? (notFound ? 'Not found' : 'Project')" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template v-if="project" #right>
          <UDropdownMenu :items="menu" :content="{ align: 'end' }">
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
        <form v-if="renaming" class="flex gap-2" @submit.prevent="rename">
          <UInput v-model="name" aria-label="Project name" class="flex-1" autofocus />
          <UButton type="submit" label="Save" />
        </form>

        <section aria-labelledby="new-chat" class="space-y-2">
          <h2 id="new-chat" class="text-sm font-medium text-muted">New chat</h2>
          <template v-if="cwdItems.length">
            <USelectMenu v-model="cwd" :items="cwdItems" value-key="value" :search-input="false" class="w-full" aria-label="Folder for the chat">
              <template #item-description="{ item }"><span class="truncate">{{ item.description }}</span></template>
            </USelectMenu>
            <UChatPrompt v-model="text" placeholder="Message piano…" enterkeyhint="send" :disabled="busy" @submit="start">
              <template #footer>
                <div class="ms-auto flex min-w-0 items-center gap-1">
                  <ChatModelPicker v-model="model" />
                  <UChatPromptSubmit :status="busy ? 'submitted' : 'ready'" :disabled="!text.trim()" />
                </div>
              </template>
            </UChatPrompt>
          </template>
          <p v-else class="text-sm text-muted">Add a repo to start a chat here.</p>
        </section>

        <section aria-labelledby="chats" class="space-y-2">
          <h2 id="chats" class="text-sm font-medium text-muted">Chats</h2>
          <p v-if="!chats.length" class="text-sm text-muted">No chats in this project yet.</p>
          <ul>
            <li v-for="c in chats" :key="c.id">
              <NuxtLink :to="`/chat/${c.id}`" class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-toned hover:bg-(--ui-bg-panel)">
                <ChatStatusDot :status="c.status" /><span class="truncate">{{ c.title || 'New chat' }}</span>
              </NuxtLink>
            </li>
          </ul>
        </section>

        <section aria-labelledby="repos" class="space-y-3">
          <h2 id="repos" class="text-sm font-medium text-muted">Repos</h2>
          <p v-if="!project.repos.length" class="text-sm text-muted">No repos yet.</p>
          <article v-for="r in project.repos" :key="r.path" class="rounded-lg bg-(--ui-bg-panel) p-3">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <h3 class="truncate text-sm font-medium text-highlighted">{{ r.name }}</h3>
                <p class="truncate text-xs text-muted">{{ r.path }}</p>
              </div>
              <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="`Remove ${r.name}`" @click="removeRepo(r.path)" />
            </div>
            <ul v-if="r.worktrees.length" class="mt-2 space-y-1">
              <li v-for="w in r.worktrees" :key="w.path" class="flex items-center gap-2 text-xs text-toned">
                <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0" aria-hidden="true" />
                <span class="font-medium">{{ w.branch }}</span><span class="truncate text-muted">{{ w.path }}</span>
              </li>
            </ul>
          </article>

          <form class="space-y-2" @submit.prevent="addRepo()">
            <div class="flex gap-2">
              <UInput v-model="repoPath" placeholder="/absolute/path/to/repo" aria-label="Repo path" class="flex-1" autocomplete="off" spellcheck="false" />
              <UButton type="submit" label="Add repo" icon="i-lucide-plus" :loading="addingRepo" :disabled="!repoPath.trim()" />
            </div>
            <div v-if="suggestItems.length" class="flex flex-wrap gap-2" role="group" aria-label="Suggested repos">
              <UButton v-for="s in suggestItems" :key="s.value" :label="s.label" :title="s.value" color="neutral" variant="soft" size="xs" :disabled="addingRepo" @click="addRepo(s.value)" />
            </div>
          </form>
        </section>

        <section v-if="project.repos.length" aria-labelledby="wt" class="space-y-2">
          <h2 id="wt" class="text-sm font-medium text-muted">New worktree</h2>
          <form class="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" @submit.prevent="createWorktree">
            <USelectMenu v-model="wt.repo" :items="repoItems" value-key="value" :search-input="false" aria-label="Repo" />
            <UInput v-model="wt.branch" placeholder="New branch" aria-label="Branch" autocomplete="off" spellcheck="false" />
            <UInput v-model="wt.base" placeholder="Base (e.g. main)" aria-label="Base ref" autocomplete="off" spellcheck="false" />
            <UButton type="submit" label="Create" :loading="creatingWt" :disabled="!wt.branch.trim() || !wt.base.trim()" />
          </form>
        </section>
      </div>
    </template>
  </UDashboardPanel>

  <UModal v-model:open="confirmOpen" title="Delete this project?" description="Only piano's record is removed. Repos, worktrees and herdr workspaces stay.">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="confirmOpen = false" />
        <UButton label="Delete" color="error" @click="removeProject" />
      </div>
    </template>
  </UModal>
</template>
