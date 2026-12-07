<script setup lang="ts">
const { create } = useChats()
const { guard } = useTrust()
const { defaultModel, load } = useModels()
await load()
const model = ref(defaultModel.value)
const text = useDraft('new')
const busy = ref(false)
const error = ref('')
const hour = new Date().getHours()
const greeting = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

const start = async () => {
  const t = text.value
  if (busy.value || !t.trim()) return
  busy.value = true
  error.value = ''
  try {
    const chatId = await guard(() => create(t, model.value))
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
  <UDashboardPanel :ui="{ body: 'items-center justify-center' }">
    <template #header><UDashboardNavbar title="piano"><template #leading><UDashboardSidebarCollapse color="neutral" /></template></UDashboardNavbar></template>
    <template #body>
      <div class="flex w-full max-w-2xl flex-col items-center gap-6 text-center">
        <span class="grid size-11 place-items-center rounded-xl bg-primary text-inverted"><UIcon name="i-lucide-piano" class="size-6" /></span>
        <div>
          <p class="text-sm text-muted">{{ greeting }}</p>
          <h1 class="text-2xl font-semibold">What are we working on?</h1>
        </div>
        <ChatComposer v-model="text" v-model:model="model" class="text-left" :status="busy ? 'submitted' : 'ready'" :disabled="busy" :error="error" @submit="start()" />
      </div>
    </template>
  </UDashboardPanel>
</template>
