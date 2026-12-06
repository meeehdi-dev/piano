<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const colorMode = useColorMode()
const route = useRoute()
const { chats, remove } = useChats()
useChatsPolling()
const menu = [[
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
  { label: 'Toggle theme', icon: 'i-lucide-sun-moon', onSelect: () => { colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark' } },
], [
  { label: 'Sign out', icon: 'i-lucide-log-out', onSelect: async () => { await authClient.signOut(); await navigateTo('/login', { external: true }) } },
]]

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
const toast = useToast()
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
        <div class="mt-6 opacity-60" :class="collapsed ? 'flex justify-center' : 'px-2'" aria-disabled="true">
          <template v-if="!collapsed">
            <p class="flex items-center gap-2 text-sm text-muted"><UIcon name="i-lucide-folder" class="size-4" />Projects <UBadge label="coming soon" color="neutral" variant="subtle" size="sm" /></p>
            <UButton icon="i-lucide-plus" label="New project" color="neutral" variant="soft" size="sm" class="mt-2" disabled />
          </template>
          <UIcon v-else name="i-lucide-folder" class="size-4 text-muted" />
        </div>
      </template>
      <template #footer="{ collapsed }">
        <UDropdownMenu :items="menu" :content="{ side: 'top', align: 'start' }">
          <UButton icon="i-lucide-user" :label="collapsed ? undefined : 'Owner'" color="neutral" variant="ghost" block :square="collapsed" />
        </UDropdownMenu>
      </template>
    </UDashboardSidebar>
    <slot />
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
