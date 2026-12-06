<script setup lang="ts">
const { create } = useChats()
const { guard } = useTrust()
const { defaultModel, load } = useModels()
await load()
const model = ref(defaultModel.value)
const text = ref('')
const busy = ref(false)
const error = ref('')
const hour = new Date().getHours()
const greeting = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
const suggestions = [
  'Explain how Tailscale serve works',
  'Write a launchd plist for a Node server',
  'Review my SQL schema for chat history',
  'Summarise what changed in my last commit',
]

const start = async (t = text.value) => {
  if (busy.value || !t.trim()) return
  busy.value = true
  error.value = ''
  try {
    await navigateTo(`/chat/${await guard(() => create(t, model.value))}`)
  } catch (e) {
    const m = apiError(e, 'Could not start the chat. Try again.')
    error.value = m.code === 'cancelled' ? '' : m.message
    busy.value = false
  }
}
</script>

<template>
  <UDashboardPanel :ui="{ body: 'items-center justify-center' }">
    <template #header><UDashboardNavbar title="piano" /></template>
    <template #body>
      <div class="flex w-full max-w-2xl flex-col items-center gap-6 text-center">
        <span class="grid size-11 place-items-center rounded-xl bg-primary text-inverted"><UIcon name="i-lucide-piano" class="size-6" /></span>
        <div>
          <p class="text-sm text-muted">{{ greeting }}</p>
          <h1 class="text-2xl font-semibold">What are we working on?</h1>
        </div>
        <UChatPrompt v-model="text" class="w-full text-left" placeholder="Message piano…" :disabled="busy" :error="error ? new Error(error) : undefined" @submit="start()">
          <template #footer>
            <div class="ms-auto flex min-w-0 items-center gap-1">
              <ChatModelPicker v-model="model" />
              <UChatPromptSubmit :status="busy ? 'submitted' : 'ready'" :disabled="!text.trim()" />
            </div>
          </template>
        </UChatPrompt>
        <p v-if="error" class="text-sm text-error" role="alert">{{ error }}</p>
        <div class="flex flex-wrap justify-center gap-2" role="group" aria-label="Suggestions">
          <UButton v-for="s in suggestions" :key="s" :label="s" color="neutral" variant="soft" size="sm" :disabled="busy" @click="start(s)" />
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
