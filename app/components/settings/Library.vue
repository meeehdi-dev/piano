<script setup lang="ts">
import type { LibraryItem } from '#shared/types/library'

const { kind } = defineProps<{ kind: 'skills' | 'prompts' }>()
const label = kind === 'skills' ? 'skill' : 'prompt'
const skills = kind === 'skills'
const { items, refresh, create, update, remove } = useLibrary(kind)
const loadError = ref('')
try {
  await refresh()
} catch (e) {
  loadError.value = apiError(e, 'Could not load the list.').message
}

// editing: null = list, '' = new, else name
const editing = ref<string | null>(null)
const SKILL_TEMPLATE = '---\nname: \ndescription: \n---\n\n'
const form = reactive({ name: '', description: '', body: '', text: '' })
const saving = ref(false),
  error = ref(''),
  confirm = ref(false)
const orig = ref('')
const snap = () => JSON.stringify({ ...form })
const dirty = computed(() => snap() !== orig.value)
const open = (i?: LibraryItem) => {
  Object.assign(form, {
    name: i?.name ?? '',
    description: i?.description ?? '',
    body: i?.body ?? '',
    text: i ? (i.text ?? '') : SKILL_TEMPLATE,
  })
  orig.value = i ? snap() : ''
  editing.value = i?.name ?? ''
  error.value = ''
  confirm.value = false
}
const current = computed(() => items.value.find((i) => i.name === editing.value))
const content = () => (skills ? { text: form.text } : { description: form.description, body: form.body })
const submit = async () => {
  saving.value = true
  error.value = ''
  try {
    if (editing.value) await update(editing.value, content())
    else await create({ name: form.name.trim(), ...content() })
    editing.value = null
  } catch (e) {
    error.value = apiError(e, `Could not save the ${label}.`).message
  } finally {
    saving.value = false
  }
}
const del = async () => {
  saving.value = true
  try {
    await remove(editing.value!)
    editing.value = null
  } catch (e) {
    error.value = apiError(e, `Could not delete the ${label}.`).message
    confirm.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="loadError" role="alert" class="text-sm text-error">{{ loadError }}</p>
    <template v-if="editing === null">
      <ul v-if="items.length" class="flex flex-col gap-1 rounded-lg bg-(--ui-bg-base) p-1">
        <li v-for="i in items" :key="i.name">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-elevated"
            @click="open(i)"
          >
            <span class="shrink-0 font-medium">{{ kind === 'prompts' ? '/' : '' }}{{ i.name }}</span>
            <UBadge v-if="i.error" label="Broken" color="error" variant="soft" size="sm" />
            <span class="min-w-0 truncate text-xs" :class="i.error ? 'text-error' : 'text-muted'">{{
              i.error || i.description
            }}</span>
            <span v-if="i.dir" class="ml-auto shrink-0 pl-2 font-mono text-xs text-dimmed">{{
              i.dir.replace(/^\/(Users|home)\/[^/]+/, '~')
            }}</span>
          </button>
        </li>
      </ul>
      <p v-else class="text-sm text-muted">None yet.</p>
      <UButton :label="`New ${label}`" icon="i-lucide-plus" class="self-start" @click="open()" />
    </template>
    <template v-else>
      <Teleport defer to="#settings-back">
        <UButton
          :label="`All ${kind}`"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          @click="editing = null"
        />
      </Teleport>
      <form class="flex flex-col gap-3" @submit.prevent="submit">
        <p v-if="current?.error" role="alert" class="text-sm text-error">
          This file is broken: {{ current.error }}. Saving rewrites it.
        </p>
        <UFormField v-if="!editing" label="Name" description="Lowercase letters, digits and dashes."
          ><UInput v-model="form.name" class="w-full"
        /></UFormField>
        <UFormField v-if="skills" label="SKILL.md"
          ><UTextarea v-model="form.text" :rows="14" autoresize :maxrows="40" class="w-full font-mono"
        /></UFormField>
        <template v-else>
          <UFormField label="Description"><UInput v-model="form.description" class="w-full" /></UFormField>
          <UFormField label="Template"
            ><UTextarea v-model="form.body" :rows="10" autoresize :maxrows="30" class="w-full font-mono"
          /></UFormField>
        </template>
        <SettingsSaveBar
          :dirty="dirty || !editing"
          :saving="saving"
          :error="error"
          @save="submit"
          @reset="open(current)"
        />
        <div v-if="editing" class="flex gap-2">
          <UButton
            v-if="!confirm"
            :label="`Delete ${label}`"
            color="error"
            variant="soft"
            :disabled="saving"
            @click="confirm = true"
          />
          <template v-else>
            <UButton label="Confirm delete" color="error" :loading="saving" @click="del" />
            <UButton label="Keep" color="neutral" variant="soft" @click="confirm = false" />
          </template>
        </div>
      </form>
    </template>
  </div>
</template>
