<script setup lang="ts">
const colorMode = useColorMode()
const menu = [[
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
  { label: 'Toggle theme', icon: 'i-lucide-sun-moon', onSelect: () => { colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark' } },
], [
  { label: 'Sign out', icon: 'i-lucide-log-out', onSelect: async () => { await authClient.signOut(); await navigateTo('/login', { external: true }) } },
]]
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible class="bg-(--ui-bg-base)">
      <template #header>
        <NuxtLink to="/" class="flex items-center gap-2 font-semibold"><UIcon name="i-lucide-piano" class="size-5 text-primary" />piano</NuxtLink>
      </template>
      <template #default="{ collapsed }">
        <UButton to="/" icon="i-lucide-square-pen" label="New chat" color="primary" block :square="collapsed" :label-class="collapsed ? 'hidden' : ''" />
        <p v-if="!collapsed" class="px-2 pt-4 text-sm text-muted">No chats yet</p>
        <UNavigationMenu :collapsed="collapsed" orientation="vertical" class="mt-4" :items="[{ label: 'Projects', icon: 'i-lucide-folder', badge: 'soon', disabled: true }]" />
      </template>
      <template #footer="{ collapsed }">
        <UDropdownMenu :items="menu" :content="{ side: 'top', align: 'start' }">
          <UButton icon="i-lucide-user" :label="collapsed ? undefined : 'Owner'" color="neutral" variant="ghost" block :square="collapsed" />
        </UDropdownMenu>
      </template>
    </UDashboardSidebar>
    <slot />
  </UDashboardGroup>
</template>
