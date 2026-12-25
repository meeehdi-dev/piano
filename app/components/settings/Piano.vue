<script setup lang="ts">
// piano's own settings. 'auto' has no '/', so it cannot equal a provider/modelId value.
const { piano, savePiano } = useSettings()
const { models, load } = useModels()
void load()

const stored = computed(() => {
  const m = piano.value?.titleModel
  return m ? `${m.provider}/${m.modelId}` : 'auto'
})
const value = ref(stored.value)
const reset = () => {
  value.value = stored.value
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
  saving.value = true
  error.value = ''
  try {
    await savePiano({ titleModel: value.value === 'auto' ? null : { provider: provider!, modelId: id.join('/') } })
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
      piano's settings.json is not valid JSON. Fix it by hand; editing is disabled.
    </p>
    <UFormField
      label="Title model"
      help="Used for chat titles and icons. If the model is not available, piano uses Automatic."
    >
      <USelectMenu v-model="value" :items="items" value-key="value" class="w-full" :disabled="readOnly" />
    </UFormField>
    <SettingsSaveBar
      :dirty="value !== stored && !readOnly"
      :saving="saving"
      :error="error"
      @save="submit"
      @reset="reset"
    />
  </div>
</template>
