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
const form = reactive({ name: '', description: '', body: '', text: '' })
const saving = ref(false),
  error = ref('')
const orig = ref('')
const snap = () => JSON.stringify({ ...form })
const dirty = computed(() => snap() !== orig.value)
const open = (i?: LibraryItem) => {
  Object.assign(form, {
    name: i?.name ?? '',
    description: i?.description ?? '',
    body: i?.body ?? '',
    text: i?.text ?? '',
  })
  orig.value = i ? snap() : ''
  editing.value = i?.name ?? ''
  error.value = ''
}
const current = computed(() => items.value.find((i) => i.name === editing.value))
// A broken skill has no parsed body, so it is edited (and fixed) as raw SKILL.md.
const raw = computed(() => skills && !!current.value?.error)
const content = () => ({
  name: form.name.trim(),
  ...(raw.value ? { text: form.text } : { description: form.description, body: form.body }),
})
const submit = async () => {
  saving.value = true
  error.value = ''
  try {
    if (editing.value) await update(editing.value, content())
    else await create(content())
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
            class="flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left text-sm hover:bg-elevated"
            @click="open(i)"
          >
            <span class="flex items-center gap-2">
              <span class="truncate font-medium">{{ kind === 'prompts' ? '/' : '' }}{{ i.name }}</span>
              <UBadge v-if="i.error" label="Broken" color="error" variant="soft" size="sm" />
              <span v-if="i.dir" class="ml-auto shrink-0 pl-2 font-mono text-xs text-dimmed">{{
                i.dir.replace(/^\/(Users|home)\/[^/]+/, '~')
              }}</span>
            </span>
            <span class="line-clamp-2 text-xs" :class="i.error ? 'text-error' : 'text-muted'">{{
              i.error || i.description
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
          variant="soft"
          @click="editing = null"
        />
      </Teleport>
      <form class="flex flex-col gap-3" @submit.prevent="submit">
        <p v-if="current?.error" role="alert" class="text-sm text-error">
          This file is broken: {{ current.error }}. Saving rewrites it.
        </p>
        <SettingsDeleteButton
          v-if="editing"
          :label="`Delete ${label}`"
          :note="skills ? 'Removes the skill folder (a symlink is unlinked, its target stays).' : undefined"
          :busy="saving"
          @confirm="del"
        />
        <UFormField
          label="Name"
          :description="`Lowercase letters, digits and dashes. Renaming renames the ${skills ? 'folder' : 'file'}.`"
          ><UInput v-model="form.name" class="w-full"
        /></UFormField>
        <UFormField v-if="raw" label="SKILL.md"
          ><UTextarea v-model="form.text" :rows="14" autoresize :maxrows="40" class="w-full font-mono"
        /></UFormField>
        <template v-else>
          <UFormField
            label="Description"
            :description="skills ? 'What the skill does and when to use it; pi shows this to the model.' : undefined"
            ><SettingsLineArea v-model="form.description"
          /></UFormField>
          <SettingsMarkdownField
            :key="editing ?? ''"
            v-model="form.body"
            :label="skills ? 'Instructions' : 'Template'"
            :rows="skills ? 14 : 10"
          />
        </template>
        <SettingsSaveBar
          :dirty="dirty || !editing"
          :saving="saving"
          :error="error"
          @save="submit"
          @reset="open(current)"
        />
      </form>
    </template>
  </div>
</template>
