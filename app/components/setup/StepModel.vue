<script setup lang="ts">
const props = defineProps<{ state: SetupState; from?: string }>()
const emit = defineEmits<{ refresh: [] }>()

interface Model { provider: string; modelId: string; name: string; reasoning: boolean; thinkingLevels: string[] }
const { data: models, error: loadError, status } = await useFetch<Model[]>('/api/model-access/models', { headers: useRequestHeaders(['cookie']), default: () => [] })

const cur = computed(() => props.state.defaultModel)
const changing = ref(false)
const modelId = ref(cur.value?.modelId ?? '')
const thinking = ref(cur.value?.thinkingLevel ?? 'off')
const busy = ref(false)
const error = ref('')

const items = computed(() => models.value.map((m) => ({ label: m.name, description: m.modelId, value: m.modelId })))
const picked = computed(() => models.value.find((m) => m.modelId === modelId.value))
const levels = computed(() => ((picked.value?.thinkingLevels.length ?? 0) > 1 ? picked.value!.thinkingLevels : []))
watch(picked, (m) => { if (m && !m.thinkingLevels.includes(thinking.value)) thinking.value = m.thinkingLevels.includes('off') ? 'off' : (m.thinkingLevels[0] ?? 'off') })

const curName = computed(() => models.value.find((m) => m.modelId === cur.value?.modelId)?.name ?? cur.value?.modelId)
const done = () => navigateTo(props.from || '/')

async function save() {
  if (!picked.value) return
  busy.value = true
  error.value = ''
  try {
    await $fetch('/api/model-access', { method: 'PUT', body: { modelId: modelId.value, thinkingLevel: levels.value.length ? thinking.value : null } })
    emit('refresh')
    await done()
  } catch (e) { error.value = apiError(e).message }
  busy.value = false
}
</script>

<template>
  <div class="space-y-4">
    <div>
      <h2 class="text-lg font-semibold">{{ cur && !changing ? 'Default model' : 'Pick a default model' }}</h2>
      <p class="text-sm text-muted">Choose what new chats use.</p>
    </div>
    <SetupHowTo title="Good to know"><p>New chats start with this model; existing chats keep theirs.</p></SetupHowTo>

    <template v-if="cur && !changing">
      <div class="flex items-center gap-3 rounded-lg bg-(--ui-bg-panel) p-3">
        <UIcon name="i-lucide-sparkles" class="size-5" />
        <div class="min-w-0 grow"><b>{{ curName }}</b><p v-if="cur.thinkingLevel" class="text-xs text-muted">Thinking: {{ cur.thinkingLevel }}</p></div>
      </div>
      <div class="flex gap-2">
        <UButton class="grow justify-center" label="Keep" @click="done" />
        <UButton color="neutral" variant="soft" class="grow justify-center" label="Change" @click="changing = true" />
      </div>
    </template>

    <form v-else class="space-y-4" @submit.prevent="save">
      <UAlert v-if="loadError" color="error" variant="soft" :description="apiError(loadError).message" />
      <UAlert v-else-if="status === 'success' && !models.length" color="warning" variant="soft" description="No models available. Reconnect a model first." />
      <UAlert v-if="error" color="error" variant="soft" :description="error" />
      <UFormField label="Model">
        <USelectMenu v-model="modelId" :items="items" value-key="value" class="w-full" placeholder="Choose a model" :loading="status === 'pending'" />
      </UFormField>
      <UFormField v-if="levels.length" label="Thinking level">
        <USelect v-model="thinking" :items="picked!.thinkingLevels" class="w-full" />
      </UFormField>
      <UButton type="submit" block size="lg" :label="cur ? 'Save' : 'Finish setup'" :loading="busy" :disabled="!picked" />
    </form>
  </div>
</template>
