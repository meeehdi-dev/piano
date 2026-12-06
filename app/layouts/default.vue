<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'
import type { PianoStatus } from '#shared/types/project'

const colorMode = useColorMode()
const route = useRoute()
const toast = useToast()
const { chats, remove } = useChats()
useChatsPolling()
const { projects, refresh: refreshProjects, create: createProject } = useProjects()
usePoll(refreshProjects, 15000)

const status = ref<PianoStatus>()
const loadStatus = async () => { status.value = await $fetch<PianoStatus>('/api/status').catch(() => undefined) }
usePoll(loadStatus, 15000)
const statusLabel = computed(() => status.value ? `pi ${status.value.pi.version || '?'} · herdr ${status.value.herdr}` : 'Status unavailable')
const menu = computed(() => [
  [{ label: statusLabel.value, icon: 'i-lucide-activity', disabled: true }],
  [{ label: 'Toggle theme', icon: 'i-lucide-sun-moon', onSelect: () => { colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark' } }],
])

const newProjectOpen = ref(false)
const projectName = ref('')
const creatingProject = ref(false)
const submitProject = async () => {
  const name = projectName.value.trim()
  if (!name || creatingProject.value) return
  creatingProject.value = true
  try {
    const p = await createProject(name)
    newProjectOpen.value = false
    projectName.value = ''
    await navigateTo(`/project/${p.id}`)
  } catch (e) {
    toast.add({ title: apiError(e, 'Could not create the project.').message, color: 'error' })
  } finally { creatingProject.value = false }
}

const groups = computed(() => {
  const day = new Date().setHours(0, 0, 0, 0)
  const DAY = 86_400_000
  const out = [
    { label: 'Today', items: [] as ChatSummary[] },
    { label: 'Yesterday', items: [] as ChatSummary[] },
    { label: 'Previous 7 days', items: [] as ChatSummary[] },
    { label: 'Older', items: [] as ChatSummary[] },
  ]
  for (const c of chats.value) {
    const g = c.updatedAt >= day ? 0 : c.updatedAt >= day - DAY ? 1 : c.updatedAt >= day - 7 * DAY ? 2 : 3
    out[g]!.items.push(c)
  }
  return out.filter(g => g.items.length)
})

const pending = ref<ChatSummary>()
const confirmOpen = computed({ get: () => !!pending.value, set: (v) => { if (!v) pending.value = undefined } })
const deleting = ref(false)
const confirmDelete = async () => {
  const c = pending.value
  if (!c) return
  deleting.value = true
  try {
    await remove(c.id)
    pending.value = undefined
    if (route.params.id === c.id) await navigateTo('/')
  } catch {
    toast.add({ title: 'Could not delete the chat', color: 'error' })
  } finally { deleting.value = false }
}
const rowMenu = (c: ChatSummary) => [[{ label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => { pending.value = c } }]]
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible class="bg-(--ui-bg-base)">
      <template #header="{ collapsed }">
        <div class="flex w-full items-center" :class="collapsed ? 'justify-center' : 'justify-between'">
          <NuxtLink v-if="!collapsed" to="/" class="flex items-center gap-2 font-semibold"><UIcon name="i-lucide-piano" class="size-5 text-primary" />piano</NuxtLink>
          <UTooltip text="New chat">
            <UButton to="/" icon="i-lucide-square-pen" color="neutral" variant="ghost" square aria-label="New chat" />
          </UTooltip>
        </div>
      </template>
      <template #default="{ collapsed }">
        <nav v-if="!collapsed" aria-label="Chats" class="mt-4 space-y-4">
          <p v-if="!groups.length" class="px-2 text-sm text-muted">No chats yet</p>
          <section v-for="g in groups" :key="g.label">
            <h2 class="px-2 pb-1 text-xs font-medium text-muted">{{ g.label }}</h2>
            <ul>
              <li v-for="c in g.items" :key="c.id" class="group relative">
                <NuxtLink
                  :to="`/chat/${c.id}`"
                  class="flex items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm text-toned hover:bg-(--ui-bg-panel)"
                  active-class="bg-(--ui-bg-panel) font-medium text-highlighted"
                ><ChatStatusDot :status="c.status" /><span class="truncate">{{ c.title || 'New chat' }}</span></NuxtLink>
                <UDropdownMenu :items="rowMenu(c)" :content="{ align: 'end' }">
                  <UButton
                    icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${c.title || 'New chat'}`"
                    class="absolute end-1 top-1/2 -translate-y-1/2 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                  />
                </UDropdownMenu>
              </li>
            </ul>
          </section>
        </nav>
        <nav v-if="!collapsed" aria-label="Projects" class="mt-6">
          <div class="flex items-center justify-between ps-2">
            <h2 class="pb-1 text-xs font-medium text-muted">Projects</h2>
            <UButton icon="i-lucide-plus" color="neutral" variant="ghost" size="xs" aria-label="New project" @click="newProjectOpen = true" />
          </div>
          <p v-if="!projects.length" class="px-2 text-sm text-muted">No projects yet</p>
          <ul>
            <li v-for="p in projects" :key="p.id">
              <NuxtLink
                :to="`/project/${p.id}`"
                class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-toned hover:bg-(--ui-bg-panel)"
                active-class="bg-(--ui-bg-panel) font-medium text-highlighted"
              ><UIcon name="i-lucide-folder" class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ p.name }}</span></NuxtLink>
            </li>
          </ul>
        </nav>
        <div v-else class="mt-6 flex justify-center"><UIcon name="i-lucide-folder" class="size-4 text-muted" aria-hidden="true" /></div>
      </template>
      <template #footer="{ collapsed }">
        <UDropdownMenu :items="menu" :content="{ side: 'top', align: 'start' }">
          <UButton icon="i-lucide-settings-2" :label="collapsed ? undefined : 'Menu'" color="neutral" variant="ghost" block :square="collapsed" />
        </UDropdownMenu>
      </template>
    </UDashboardSidebar>
    <slot />
    <TrustDialog />
    <UModal v-model:open="newProjectOpen" title="New project">
      <template #body>
        <form id="new-project" @submit.prevent="submitProject">
          <UInput v-model="projectName" placeholder="Project name" aria-label="Project name" class="w-full" autofocus />
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton label="Cancel" color="neutral" variant="soft" @click="newProjectOpen = false" />
          <UButton type="submit" form="new-project" label="Create" :loading="creatingProject" :disabled="!projectName.trim()" />
        </div>
      </template>
    </UModal>
    <UModal v-model:open="confirmOpen" title="Delete this chat?" :description="pending?.title || 'New chat'">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton label="Cancel" color="neutral" variant="soft" @click="pending = undefined" />
          <UButton label="Delete" color="error" :loading="deleting" @click="confirmDelete" />
        </div>
      </template>
    </UModal>
  </UDashboardGroup>
</template>
