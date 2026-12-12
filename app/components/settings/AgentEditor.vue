<script setup lang="ts">
import type { Agent, AgentInput, AgentMode } from '#shared/types/agent'

// agent undefined = create. PUT replaces the managed keys, so the full agent is always sent.
const { agent } = defineProps<{ agent?: Agent }>()
const emit = defineEmits<{ saved: [a: Agent]; deleted: []; cancel: [] }>()
const { create, update, remove } = useAgents()
const { models, load } = useModels()
void load()

const modes: { label: string; value: AgentMode; description: string }[] = [
  { label: 'All', value: 'all', description: 'Sidebar agent and subagent.' },
  { label: 'Primary', value: 'primary', description: 'Sidebar agent only.' },
  {
    label: 'Subagent',
    value: 'subagent',
    description: 'Hidden from the sidebar; reachable through the subagent tool.',
  },
]
// pi's agent `model` is `provider/modelId[:thinking]`; the form edits the two parts separately.
const ref0 = agent?.model ? parseModelRef(agent.model) : undefined
const blank = () => ({
  name: agent?.name ?? '',
  description: agent?.description ?? '',
  mode: agent?.mode ?? ('all' as AgentMode),
  icon: agent?.icon ?? (null as string | null),
  cwd: agent?.cwd ?? (null as string | null),
  model: ref0 ? `${ref0.provider}/${ref0.modelId}` : (agent?.model ?? (null as string | null)),
  thinking: ref0?.thinkingLevel ?? (null as string | null),
  tools: [...(agent?.tools ?? [])],
  instructions: agent?.instructions ?? '',
})
const f = ref(blank())
const reset = () => {
  f.value = blank()
}
const dirty = computed(() => !agent || JSON.stringify(f.value) !== JSON.stringify(blank()))
const pickerOpen = ref(false)
// Keep an unknown model value selectable.
const modelItems = computed(() => {
  const items = models.value.map((m) => ({ label: m.name, value: `${m.provider}/${m.modelId}` }))
  return f.value.model && !items.some((i) => i.value === f.value.model)
    ? [{ label: f.value.model, value: f.value.model }, ...items]
    : items
})
const levelsOf = (id: string | null) => selectableLevels(models.value.find((x) => `${x.provider}/${x.modelId}` === id))
const levelItems = computed(() => {
  const ls = levelsOf(f.value.model)
  return f.value.thinking && !ls.includes(f.value.thinking) ? [f.value.thinking, ...ls] : ls
})
// Switching models drops a level the new model doesn't offer.
watch(
  () => f.value.model,
  (id) => {
    if (f.value.thinking && !levelsOf(id).includes(f.value.thinking)) f.value.thinking = null
  },
)

const body = (): AgentInput => ({
  name: f.value.name.trim(),
  description: f.value.description.trim(),
  mode: f.value.mode,
  icon: f.value.icon,
  cwd: f.value.cwd,
  model: f.value.model && f.value.thinking ? `${f.value.model}:${f.value.thinking}` : f.value.model,
  tools: f.value.tools.length ? f.value.tools : null,
  instructions: f.value.instructions,
})
const saving = ref(false),
  error = ref('')
const submit = async () => {
  if (!f.value.name.trim() || !f.value.description.trim()) {
    error.value = 'Name and description are required.'
    return
  }
  saving.value = true
  error.value = ''
  try {
    const a = agent ? await update(agent.id, body()) : await create(body())
    emit('saved', a)
  } catch (e) {
    error.value = apiError(e, 'Could not save the agent.').message
  } finally {
    saving.value = false
  }
}
const confirmDelete = ref(false)
const del = async () => {
  if (!agent) return
  saving.value = true
  try {
    await remove(agent.id)
    emit('deleted')
  } catch (e) {
    error.value = apiError(e, 'Could not delete the agent.').message
    confirmDelete.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="flex flex-col gap-3" @submit.prevent="submit">
    <p v-if="agent?.error" role="alert" class="rounded-lg bg-(--ui-bg-base) p-3 text-sm text-error">
      This file is broken: {{ agent.error }}. Saving rewrites its managed keys.
    </p>
    <div class="flex items-center gap-2">
      <IconPicker v-model="f.icon" label="Agent icon" fallback="bot" />
      <UInput v-model="f.name" placeholder="Agent name (a-z, 0-9, -)" aria-label="Agent name" class="flex-1" />
    </div>
    <UFormField label="Description"><UInput v-model="f.description" class="w-full" /></UFormField>
    <UFormField label="Mode"><USelect v-model="f.mode" :items="modes" class="w-full" /></UFormField>
    <p class="-mt-2 text-xs text-muted">{{ modes.find((m) => m.value === f.mode)?.description }}</p>
    <UFormField label="Instructions"
      ><UTextarea v-model="f.instructions" :rows="8" autoresize :maxrows="24" class="w-full font-mono"
    /></UFormField>
    <UFormField label="Model" description="Default for new chats.">
      <USelectMenu
        :model-value="f.model ?? undefined"
        :items="modelItems"
        value-key="value"
        placeholder="pi default"
        class="w-full"
        @update:model-value="f.model = $event ?? null"
      />
    </UFormField>
    <UFormField v-if="levelItems.length" label="Thinking">
      <div class="flex items-center gap-2">
        <USelect
          :model-value="f.thinking ?? undefined"
          :items="levelItems.map((l) => ({ label: capitalise(l), value: l }))"
          placeholder="pi default"
          class="flex-1"
          @update:model-value="f.thinking = $event ?? null"
        />
        <UButton
          v-if="f.thinking"
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          aria-label="Use pi's default thinking level"
          @click="f.thinking = null"
        />
      </div>
    </UFormField>
    <UFormField
      label="Tools"
      description="Empty = pi's defaults. piano always adds new_chat, send_chat and questionnaire."
    >
      <UInputTags v-model="f.tools" placeholder="read, bash, edit…" class="w-full" />
    </UFormField>
    <UFormField label="Working folder" description="Empty = a folder piano creates for this agent.">
      <div class="flex items-center gap-2">
        <UButton
          label="Choose folder…"
          icon="i-lucide-folder-open"
          color="neutral"
          variant="soft"
          @click="pickerOpen = true"
        />
        <span class="min-w-0 flex-1 truncate text-sm" :class="f.cwd ? 'text-toned' : 'text-muted'">{{
          f.cwd || agent?.folder || 'Default'
        }}</span>
        <UButton
          v-if="f.cwd"
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          aria-label="Use the default folder"
          @click="f.cwd = null"
        />
      </div>
    </UFormField>
    <FolderPicker
      v-model:open="pickerOpen"
      :exclude="[]"
      :busy="false"
      @select="
        (p: string) => {
          f.cwd = p
          pickerOpen = false
        }
      "
    />
    <SettingsSaveBar :dirty="dirty" :saving="saving" :error="error" @save="submit" @reset="reset" />
    <div class="flex gap-2">
      <UButton v-if="!agent" label="Cancel" color="neutral" variant="soft" @click="emit('cancel')" />
      <template v-else>
        <UButton
          v-if="!confirmDelete"
          label="Delete agent"
          color="error"
          variant="soft"
          :disabled="saving"
          @click="confirmDelete = true"
        />
        <template v-else>
          <UButton label="Confirm delete" color="error" :loading="saving" @click="del" />
          <UButton label="Keep" color="neutral" variant="soft" @click="confirmDelete = false" />
        </template>
        <p v-if="confirmDelete" class="self-center text-xs text-muted">
          Removes the file only; the folder and its chats stay.
        </p>
      </template>
    </div>
  </form>
</template>
