<script setup lang="ts">
const { data: s } = await useAsyncData('settings-state', fetchSetupState)
const ago = (t?: number) => (t ? new Date(t).toLocaleDateString() : '')
// `claude setup-token` tokens last about a year.
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1)
const access = (m: NonNullable<typeof s.value>['modelAccess'] & {}) =>
  m.kind !== 'claude_code' ? `API key (${m.provider})`
    : m.tokenCreatedAt ? `Claude subscription · connected ${ago(m.tokenCreatedAt)} · expires ~${expires(m.tokenCreatedAt)}`
    : `Claude ${m.plan ? cap(m.plan) : 'subscription'} · managed by Claude Code (auto-refresh)`
const expires = (t?: number) => (t ? new Date(new Date(t).setFullYear(new Date(t).getFullYear() + 1)).toLocaleDateString() : '')
const rows = computed(() => !s.value ? [] : [
  { icon: 'i-lucide-key-round', title: 'Passkeys', text: `${s.value.passkeys} passkey${s.value.passkeys === 1 ? '' : 's'}`, to: '/setup?step=passkey', action: 'Manage' },
  { icon: 'i-lucide-lock', title: 'Model access', text: s.value.modelAccess ? access(s.value.modelAccess) : 'Not connected', to: '/setup?step=model', action: 'Manage' },
  { icon: 'i-lucide-sparkles', title: 'Default model', text: s.value.defaultModel ? `${s.value.defaultModel.modelId}${s.value.defaultModel.thinkingLevel ? ` · thinking ${s.value.defaultModel.thinkingLevel}` : ''}` : 'Not chosen', to: '/setup?step=default', action: 'Change' },
])
async function signOut() {
  await authClient.signOut()
  await navigateTo('/login', { external: true })
}
</script>

<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Settings"><template #leading><UDashboardSidebarCollapse /></template></UDashboardNavbar></template>
    <template #body>
      <ul class="mx-auto w-full max-w-2xl space-y-3">
        <li v-for="r in rows" :key="r.title" class="flex items-center gap-3 rounded-lg bg-(--ui-bg-base) p-4">
          <UIcon :name="r.icon" class="size-5" />
          <div class="min-w-0 grow"><b>{{ r.title }}</b><p class="truncate text-sm text-muted">{{ r.text }}</p></div>
          <UButton :to="r.to" color="neutral" variant="soft" :label="r.action" />
        </li>
        <li class="flex items-center gap-3 rounded-lg bg-(--ui-bg-base) p-4">
          <UIcon name="i-lucide-log-out" class="size-5" />
          <div class="min-w-0 grow"><b>Session</b><p class="text-sm text-muted">Signed in on this device for 30 days, renewed on use.</p></div>
          <UButton color="error" variant="soft" label="Sign out" @click="signOut" />
        </li>
      </ul>
    </template>
  </UDashboardPanel>
</template>
