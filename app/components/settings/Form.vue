<script setup lang="ts">
import type { PiSettings, SettingsPatch } from '#shared/types/settings'

// One form for the settings.json sections. An unset key (null) shows pi's default; "Reset" unsets it (the patch sends null).
const { section } = defineProps<{ section: 'general' | 'queue' | 'retry' | 'compaction' }>()
const { res, save } = useSettings()
const { models, load } = useModels()
void load()

type Field = {
  key: string
  label: string
  hint?: string
  type: 'number' | 'bool' | 'select' | 'model'
  items?: { label: string; value: string }[]
}
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const modes = [
  { label: 'One at a time', value: 'one-at-a-time' },
  { label: 'All at once', value: 'all' },
]
const sections: Record<typeof section, Field[]> = {
  general: [
    { key: 'model', label: 'Default model', type: 'model' },
    {
      key: 'defaultThinkingLevel',
      label: 'Default thinking',
      type: 'select',
      items: levels.map((l) => ({ label: l, value: l })),
    },
  ],
  queue: [
    {
      key: 'steeringMode',
      label: 'Steering messages',
      hint: 'Messages sent while a run is working.',
      type: 'select',
      items: modes,
    },
    {
      key: 'followUpMode',
      label: 'Follow-up messages',
      hint: 'Messages queued for after the run.',
      type: 'select',
      items: modes,
    },
  ],
  retry: [
    { key: 'retry.enabled', label: 'Retry failed requests', type: 'bool' },
    { key: 'retry.maxRetries', label: 'Max retries', type: 'number' },
    { key: 'retry.baseDelayMs', label: 'Base delay (ms)', type: 'number' },
    { key: 'retry.maxAgentDelayMs', label: 'Max delay (ms)', type: 'number' },
  ],
  compaction: [
    { key: 'compaction.enabled', label: 'Compact long chats', type: 'bool' },
    {
      key: 'compaction.reserveTokens',
      label: 'Reserve tokens',
      hint: 'Room kept free for the answer.',
      type: 'number',
    },
    {
      key: 'compaction.keepRecentTokens',
      label: 'Keep recent tokens',
      hint: 'Recent context a summary keeps verbatim.',
      type: 'number',
    },
  ],
}
const fields = computed(() => sections[section])
const keysOf = (f: Field) => (f.type === 'model' ? ['defaultProvider', 'defaultModel'] : [f.key])
const get = (o: PiSettings, k: string) =>
  k.split('.').reduce<unknown>((v, p) => (v as Record<string, unknown> | undefined)?.[p], o) ?? null
const set = (o: Record<string, unknown>, k: string, v: unknown) => {
  const ps = k.split('.')
  const last = ps.pop()!
  const t = ps.reduce<Record<string, unknown>>((a, p) => (a[p] ??= {}) as Record<string, unknown>, o)
  t[last] = v
}

const base = computed(() => res.value!.settings)
const defaults = computed(() => res.value!.defaults)
const form = ref<PiSettings>(structuredClone(toRaw(base.value)))
const reset = () => {
  form.value = structuredClone(toRaw(base.value))
}
const changed = computed(() =>
  fields.value.flatMap((f) => keysOf(f)).filter((k) => get(form.value, k) !== get(base.value, k)),
)
const readOnly = computed(() => !!res.value?.error)

const saving = ref(false),
  error = ref('')
const submit = async () => {
  const patch: Record<string, unknown> = {}
  for (const k of changed.value) set(patch, k, get(form.value, k))
  saving.value = true
  error.value = ''
  try {
    await save(patch as SettingsPatch)
    reset()
  } catch (e) {
    error.value = apiError(e, 'Could not save.').message
  } finally {
    saving.value = false
  }
}

const val = (f: Field) =>
  f.type === 'model'
    ? form.value.defaultModel
      ? `${form.value.defaultProvider}/${form.value.defaultModel}`
      : null
    : get(form.value, f.key)
const dflt = (f: Field) => (f.type === 'model' ? null : get(defaults.value, f.key))
const setVal = (f: Field, v: unknown) => {
  if (f.type === 'model') {
    const [p, ...m] = typeof v === 'string' ? v.split('/') : [null]
    form.value.defaultProvider = p ?? null
    form.value.defaultModel = m.length ? m.join('/') : null
  } else set(form.value as unknown as Record<string, unknown>, f.key, v === '' ? null : v)
}
const modelItems = computed(() => {
  const item = (m: (typeof models.value)[number]) => ({ label: m.name, value: `${m.provider}/${m.modelId}` })
  const { top, other } = groupModels(models.value)
  const more = other.length ? [{ type: 'label' as const, label: 'More models', value: '' }, ...other.map(item)] : []
  return [...top.map(item), ...more]
})
const placeholder = (f: Field) => (dflt(f) === null ? 'pi default' : `Default: ${dflt(f)}`)
</script>

<template>
  <div class="flex flex-col gap-4">
    <p v-if="res?.error" role="alert" class="rounded-lg bg-(--ui-bg-base) p-3 text-sm text-error">
      settings.json is not valid JSON ({{ res.error }}). Fix it by hand; editing is disabled.
    </p>
    <div v-for="f in fields" :key="f.key" class="flex items-end gap-2">
      <UFormField :label="f.label" :description="f.hint" class="min-w-0 flex-1">
        <USwitch
          v-if="f.type === 'bool'"
          :model-value="(val(f) ?? dflt(f)) as boolean"
          :disabled="readOnly"
          @update:model-value="setVal(f, $event)"
        />
        <UInput
          v-else-if="f.type === 'number'"
          type="number"
          min="0"
          class="w-full"
          :disabled="readOnly"
          :placeholder="placeholder(f)"
          :model-value="String(val(f) ?? '')"
          @update:model-value="setVal(f, $event === '' ? null : Number($event))"
        />
        <USelectMenu
          v-else-if="f.type === 'model'"
          :model-value="(val(f) ?? undefined) as string | undefined"
          :items="modelItems"
          value-key="value"
          class="w-full"
          :disabled="readOnly"
          :placeholder="placeholder(f)"
          @update:model-value="setVal(f, $event)"
        />
        <USelect
          v-else
          :model-value="(val(f) ?? undefined) as string | undefined"
          :items="f.items"
          class="w-full"
          :disabled="readOnly"
          :placeholder="placeholder(f)"
          @update:model-value="setVal(f, $event)"
        />
      </UFormField>
      <UButton
        v-if="val(f) !== null"
        label="Reset"
        color="neutral"
        variant="soft"
        size="sm"
        :disabled="readOnly"
        :aria-label="`Reset ${f.label} to pi's default`"
        @click="setVal(f, null)"
      />
    </div>
    <SettingsSaveBar
      :dirty="!!changed.length && !readOnly"
      :saving="saving"
      :error="error"
      @save="submit"
      @reset="reset"
    />
  </div>
</template>
