<script setup lang="ts">
const emit = defineEmits<{ connected: [] }>()

const PROVIDERS = [
  { label: 'Anthropic', value: 'anthropic', url: 'https://platform.claude.com/settings/keys' },
  { label: 'OpenAI', value: 'openai', url: 'https://platform.openai.com/api-keys' },
  { label: 'OpenRouter', value: 'openrouter', url: 'https://openrouter.ai/settings/keys' },
]
const provider = ref('anthropic')
const key = ref('')
const reveal = ref(false)
const busy = ref(false)
const error = ref('')
const link = computed(() => PROVIDERS.find((p) => p.value === provider.value)!.url)
const name = computed(() => PROVIDERS.find((p) => p.value === provider.value)!.label)

async function verify() {
  if (!key.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    await $fetch('/api/model-access', { method: 'PUT', body: { kind: 'api_key', provider: provider.value, key: key.value.trim() } })
    key.value = ''
    emit('connected')
  } catch (e) { error.value = apiError(e).message }
  busy.value = false
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="verify">
    <SetupHowTo title="Get a key">
      <p>Create an API key in your {{ name }} account, then paste it below. Usage is billed to that account.</p>
      <p><ULink :to="link" target="_blank" rel="noopener" class="font-medium">Get a {{ name }} key</ULink></p>
    </SetupHowTo>
    <UAlert v-if="error" color="error" variant="soft" title="Could not verify the key" :description="error" />
    <UFormField label="Provider"><USelect v-model="provider" :items="PROVIDERS" class="w-full" /></UFormField>
    <UFormField label="API key">
      <UInput v-model="key" class="w-full" :type="reveal ? 'text' : 'password'" autocomplete="off" spellcheck="false" placeholder="Paste key…">
        <template #trailing>
          <UButton color="neutral" variant="link" size="sm" :icon="reveal ? 'i-lucide-eye-off' : 'i-lucide-eye'" :aria-label="reveal ? 'Hide key' : 'Show key'" :aria-pressed="reveal" @click="reveal = !reveal" />
        </template>
      </UInput>
    </UFormField>
    <UButton type="submit" block size="lg" label="Verify" icon="i-lucide-shield-check" :loading="busy" :disabled="!key.trim()" />
  </form>
</template>
