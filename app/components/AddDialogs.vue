<script setup lang="ts">
// Sidebar project modals (add via the folder picker, edit). Mounted once in the default layout.
const { projectAddOpen, projectEdit } = useAddDialogs()
const { projects, create, update } = useProjects()
const busy = ref(false)
const toast = useToast()

const addProject = async (path: string) => {
  busy.value = true
  try {
    await create({ path })
    projectAddOpen.value = false
    void navigateTo(`/?project=${encodeURIComponent(path)}`)
  } catch (e) {
    toast.add({ title: apiError(e, 'Could not add the project.').message, color: 'error' })
  } finally {
    busy.value = false
  }
}

const editOpen = computed({
  get: () => !!projectEdit.value,
  set: (v) => {
    if (!v) projectEdit.value = undefined
  },
})
const name = ref('')
const icon = ref<string | null>(null)
const error = ref('')
watch(projectEdit, (p) => {
  if (p) {
    name.value = p.name
    icon.value = p.icon
    error.value = ''
  }
})
const save = async () => {
  const p = projectEdit.value
  if (!p || busy.value || !name.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    await update(p.path, { name: name.value.trim(), icon: icon.value })
    projectEdit.value = undefined
  } catch (e) {
    error.value = apiError(e, 'Could not save the project.').message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <FolderPicker
    v-model:open="projectAddOpen"
    :exclude="projects.map((p) => p.path)"
    :busy="busy"
    @select="addProject"
  />
  <UModal v-model:open="editOpen" title="Edit project" :description="projectEdit?.path" :dismissible="!busy">
    <template #body>
      <form id="edit-project-form" class="flex flex-col gap-2" @submit.prevent="save">
        <div class="flex items-center gap-2">
          <IconPicker v-model="icon" label="Project icon" :fallback="projectEdit?.git ? 'git-branch' : 'folder'" />
          <UInput
            v-model="name"
            required
            placeholder="Project name"
            aria-label="Project name"
            class="flex-1"
            autofocus
          />
        </div>
        <p v-if="error" role="alert" class="text-sm text-error">{{ error }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="busy" @click="editOpen = false" />
        <UButton type="submit" form="edit-project-form" label="Save" :loading="busy" :disabled="!name.trim()" />
      </div>
    </template>
  </UModal>
</template>
