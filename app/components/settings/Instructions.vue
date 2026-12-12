<script setup lang="ts">
const { instructions, saveInstructions } = useSettings()
const text = ref(instructions.value ?? '')
const reset = () => {
  text.value = instructions.value ?? ''
}
const dirty = computed(() => text.value !== (instructions.value ?? ''))
const saving = ref(false),
  error = ref('')
const submit = async () => {
  saving.value = true
  error.value = ''
  try {
    await saveInstructions(text.value)
    reset()
  } catch (e) {
    error.value = apiError(e, 'Could not save.').message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p class="text-sm text-muted">The global AGENTS.md, added to every chat.</p>
    <p class="-mt-2 text-xs text-muted">Agents also load their folder's AGENTS.md (edit it under Agents).</p>
    <SettingsMarkdownField v-model="text" label="AGENTS.md" :rows="14" />
    <SettingsSaveBar :dirty="dirty" :saving="saving" :error="error" @save="submit" @reset="reset" />
  </div>
</template>
