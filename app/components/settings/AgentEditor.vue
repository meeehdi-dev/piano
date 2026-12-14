<script setup lang="ts">
import type { Agent, AgentInput, AgentMode } from '#shared/types/agent'

// agent undefined = create. PUT replaces the managed keys, so the full agent is always sent.
const { agent } = defineProps<{ agent?: Agent }>()
const emit = defineEmits<{ saved: [a: Agent]; deleted: [] }>()
const { create, update, remove } = useAgents()
const { models, load } = useModels()
void load()

const modes: { label: string; value: AgentMode }[] = [
  { label: 'Primary', value: 'primary' },
  { label: 'Subagent', value: 'subagent' },
]
// pi's built-in tools; others (extensions, MCP) can be typed in.
const builtinTools = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls', 'codemode', 'tool_search']
const toolItems = computed(() => [...new Set([...builtinTools, ...f.value.tools])])
// pi's agent `model` is `provider/modelId[:thinking]`; the form edits the two parts separately.
const ref0 = agent?.model ? parseModelRef(agent.model) : undefined
// The folder's AGENTS.md as loaded: the shown value and the baseline for "changed".
const saved = ref('')
const blank = () => ({
  name: agent?.name ?? '',
  description: agent?.description ?? '',
  mode: agent?.mode ?? ('primary' as AgentMode),
  icon: agent?.icon ?? (null as string | null),
  cwd: agent?.cwd ?? (null as string | null),
  model: ref0 ? `${ref0.provider}/${ref0.modelId}` : (agent?.model ?? (null as string | null)),
  thinking: ref0?.thinkingLevel ?? (null as string | null),
  tools: [...(agent?.tools ?? [])],
  instructions: saved.value,
  prompt: agent?.body ?? '',
})
const f = ref(blank())
const reset = () => {
  f.value = blank()
}
const dirty = computed(() => !agent || JSON.stringify(f.value) !== JSON.stringify(blank()))
// Effective folder: the chosen one, else the agent's own (a rename keeps an existing default folder, server side), else the new agent's default.
const instrKey = computed(() =>
  f.value.cwd
    ? `cwd=${encodeURIComponent(f.value.cwd)}`
    : agent
      ? `cwd=${encodeURIComponent(agent.folder)}`
      : `agent=${encodeURIComponent(f.value.name.trim())}`,
)
let loadSeq = 0
let lastCwd = f.value.cwd
watch(
  instrKey,
  async (q) => {
    // typing a new agent's name changes only the default folder: keep what was typed
    const cwdChanged = f.value.cwd !== lastCwd
    lastCwd = f.value.cwd
    const untouched = f.value.instructions === saved.value
    const n = ++loadSeq
    let text = ''
    try {
      text = (await $fetch<{ text: string }>(`/api/agents/instructions?${q}`)).text
    } catch {
      /* unreadable or not allowed: treat as empty */
    }
    if (n !== loadSeq) return
    saved.value = text
    if (cwdChanged || untouched) f.value.instructions = text
  },
  { immediate: true },
)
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
  // Only the visible field, and only when changed (undefined leaves the file untouched).
  instructions: f.value.mode === 'primary' && f.value.instructions !== saved.value ? f.value.instructions : undefined,
  body: f.value.mode === 'subagent' && f.value.prompt !== (agent?.body ?? '') ? f.value.prompt : undefined,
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
const del = async () => {
  if (!agent) return
  saving.value = true
  try {
    await remove(agent.id)
    emit('deleted')
  } catch (e) {
    error.value = apiError(e, 'Could not delete the agent.').message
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
    <p v-if="agent?.readOnly" class="rounded-lg bg-(--ui-bg-base) p-3 text-sm text-muted">{{ agent.readOnly }}</p>
    <fieldset :disabled="!!agent?.readOnly" class="flex min-w-0 flex-col gap-3 border-0 p-0">
      <div class="flex items-center gap-2">
        <IconPicker v-model="f.icon" label="Agent icon" fallback="bot" />
        <UInput v-model="f.name" placeholder="Agent name (a-z, 0-9, -)" aria-label="Agent name" class="flex-1" />
      </div>
      <SettingsDeleteButton
        v-if="agent && !agent.readOnly"
        label="Delete agent"
        note="Removes the file only; the folder and its chats stay."
        :busy="saving"
        @confirm="del"
      />
      <UFormField label="Description"><SettingsLineArea v-model="f.description" /></UFormField>
      <UFormField label="Mode"><USelect v-model="f.mode" :items="modes" class="w-full" /></UFormField>
      <UFormField label="Model">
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
      <UFormField label="Tools">
        <USelectMenu
          v-model="f.tools"
          :items="toolItems"
          multiple
          create-item
          placeholder="pi default"
          class="w-full"
          @create="(t: string) => f.tools.push(t.trim())"
        />
      </UFormField>
      <UFormField label="Working folder">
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
      <template v-if="f.mode === 'primary'">
        <SettingsMarkdownField v-model="f.instructions" label="Instructions" :rows="8" />
      </template>
      <template v-else>
        <SettingsMarkdownField v-model="f.prompt" label="Prompt" :rows="8" />
      </template>
    </fieldset>
    <SettingsSaveBar
      v-if="!agent?.readOnly"
      :dirty="dirty"
      :saving="saving"
      :error="error"
      @save="submit"
      @reset="reset"
    />
  </form>
</template>
