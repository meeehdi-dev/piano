<script setup lang="ts">
import type { PianoPatch } from '#shared/types/settings'

// piano's own settings. 'auto' has no '/', so it cannot equal a provider/modelId value.
const { piano, savePiano } = useSettings()
const { models, load } = useModels()
void load()

const stored = computed(() => {
  const m = piano.value?.titleModel
  return m ? `${m.provider}/${m.modelId}` : 'auto'
})
const value = ref(stored.value)
const storedPrune = computed(() => piano.value?.prune ?? true)
const prune = ref(storedPrune.value)
const reset = () => {
  value.value = stored.value
  prune.value = storedPrune.value
}
const readOnly = computed(() => !!piano.value?.error)
// Keep an unknown model value selectable.
const items = computed(() => {
  const list = modelItems(models.value)
  const known = value.value === 'auto' || list.some((i) => i.value === value.value)
  return [
    { label: 'Automatic', value: 'auto' },
    ...(known ? [] : [{ label: value.value, value: value.value }]),
    ...list,
  ]
})

const saving = ref(false),
  error = ref('')
const submit = async () => {
  // Split at the first '/' only: a model id may hold '/' or ':'.
  const [provider, ...id] = value.value.split('/')
  // Decide before the first await: a response can bring values changed elsewhere, which must not count as edits here.
  const patches: PianoPatch[] = []
  if (value.value !== stored.value)
    patches.push({ titleModel: value.value === 'auto' ? null : { provider: provider!, modelId: id.join('/') } })
  if (prune.value !== storedPrune.value) patches.push({ prune: prune.value })
  saving.value = true
  error.value = ''
  try {
    // One key per request. If the second one fails, its field stays unsaved.
    for (const patch of patches) await savePiano(patch)
    reset()
  } catch (e) {
    error.value = apiError(e, 'Could not save.').message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <p v-if="piano?.error" role="alert" class="rounded-lg bg-(--ui-bg-base) p-2 text-sm text-error">
      piano's settings.json cannot be read or is not valid JSON. Fix it by hand; editing is disabled.
    </p>
    <UFormField
      label="Title model"
      help="Used for chat titles and icons. If the model is not available, piano uses Automatic."
    >
      <USelectMenu v-model="value" :items="items" value-key="value" class="w-full" :disabled="readOnly || saving" />
    </UFormField>
    <UFormField
      label="Clean up old sessions"
      description="Once a day, moves pi sessions untouched for 30 days to the Trash (also ones from the terminal; sidebar chats are kept). Also cleans up old pi releases and trust entries of deleted folders."
    >
      <USwitch v-model="prune" :disabled="readOnly || saving" />
    </UFormField>
    <SettingsSaveBar
      :dirty="(value !== stored || prune !== storedPrune) && !readOnly"
      :saving="saving"
      :error="error"
      @save="submit"
      @reset="reset"
    />
  </div>
</template>
