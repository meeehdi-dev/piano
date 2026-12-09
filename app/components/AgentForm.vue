<script setup lang="ts">
// Mounted by RowActionDialogs; state comes from useRowActions.
const toast = useToast()
const { create, update } = useAgents()
const { agentFormOpen: open, agentFormToken: token, formAgent } = useRowActions()

const name = ref('')
const icon = ref<string | null>(null)
const mode = ref<'new' | 'existing'>('new')
const instructions = ref('')
const cwd = ref('')
const pickerOpen = ref(false)
const saving = ref(false)
const error = ref('')
const editing = computed(() => !!formAgent.value)
watch(open, (o) => {
  if (!o) return
  name.value = formAgent.value?.name ?? ''
  icon.value = formAgent.value?.icon ?? null
  mode.value = 'new'
  instructions.value = ''
  cwd.value = ''
  error.value = ''
})

const ready = computed(() => !!name.value.trim() && (editing.value || mode.value === 'new' || !!cwd.value))
const submit = async () => {
  const n = name.value.trim()
  if (!ready.value || saving.value) return
  saving.value = true
  error.value = ''
  const target = formAgent.value?.id
  const mine = token.value // a late save must not close the dialog reopened for another agent
  try {
    if (target) await update(target, { name: n, icon: icon.value })
    else {
      const a = await create({
        name: n, icon: icon.value,
        ...(mode.value === 'existing' ? { cwd: cwd.value } : instructions.value.trim() ? { instructions: instructions.value } : {}),
      })
      await navigateTo(`/?agent=${a.id}`)
    }
    if (token.value === mine) open.value = false
  } catch (e) {
    const m = apiError(e, target ? 'Could not update the agent.' : 'Could not create the agent.')
    if (m.code === 'cancelled') return
    if (token.value === mine) error.value = m.message
    else toast.add({ title: m.message, color: 'error' })
  } finally { saving.value = false }
}
</script>

<template>
  <UModal v-model:open="open" :title="editing ? 'Edit agent' : 'New agent'" :dismissible="!saving">
    <template #body>
      <form id="agent-form" class="flex flex-col gap-3" @submit.prevent="submit">
        <div class="flex items-center gap-2">
          <IconPicker v-model="icon" label="Agent icon" fallback="bot" />
          <UInput v-model="name" placeholder="Agent name" aria-label="Agent name" class="flex-1" autofocus />
        </div>
        <template v-if="!editing">
          <URadioGroup v-model="mode" orientation="horizontal" legend="Folder" :items="[{ label: 'New folder', value: 'new' }, { label: 'Existing folder', value: 'existing' }]" />
          <template v-if="mode === 'new'">
            <UTextarea v-model="instructions" :rows="6" placeholder="Instructions (optional)" aria-label="Instructions" class="w-full" />
            <p class="text-sm text-muted">Created in ~/.piano/agents. Written once as AGENTS.md; edit it in the folder afterwards.</p>
          </template>
          <div v-else class="flex items-center gap-2">
            <UButton label="Choose folder…" icon="i-lucide-folder-open" color="neutral" variant="soft" @click="pickerOpen = true" />
            <span class="min-w-0 truncate text-sm" :class="cwd ? 'text-toned' : 'text-muted'">{{ cwd || 'No folder chosen' }}</span>
          </div>
        </template>
        <p v-if="error" role="alert" class="text-sm text-error">{{ error }}</p>
      </form>
      <RepoPicker v-model:open="pickerOpen" folder :exclude="[]" :busy="false" @select="(p: string) => { cwd = p; pickerOpen = false }" />
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="saving" @click="open = false" />
        <UButton type="submit" form="agent-form" :label="editing ? 'Save' : 'Create'" :loading="saving" :disabled="!ready" />
      </div>
    </template>
  </UModal>
</template>
