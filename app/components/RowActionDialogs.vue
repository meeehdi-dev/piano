<script setup lang="ts">
// Mounted once in the default layout; state comes from useRowActions.
const toast = useToast()
const { create, update } = useProjects()
const ra = useRowActions()
const { formOpen, formToken, formProject, pickerOpen, pickerProject, pickerBusy, chatPending, projectPending } = ra

const name = ref('')
const icon = ref<string | null>(null)
const saving = ref(false)
watch(formOpen, (o) => {
  if (o) { name.value = formProject.value?.name ?? ''; icon.value = formProject.value?.icon ?? null }
})
const editing = computed(() => !!formProject.value)

const submit = async () => {
  const n = name.value.trim()
  if (!n || saving.value) return
  saving.value = true
  const target = formProject.value?.id // a late save must not close the dialog reopened for another project
  const token = formToken.value
  const same = () => formToken.value === token
  try {
    if (target) await update(target, { name: n, icon: icon.value })
    else {
      const p = await create(n, icon.value)
      await navigateTo(`/project/${p.id}`)
    }
    if (same()) formOpen.value = false
  } catch (e) {
    const m = apiError(e, target ? 'Could not update the project.' : 'Could not create the project.')
    if (m.code !== 'cancelled') toast.add({ title: m.message, color: 'error' })
  } finally { saving.value = false }
}

const chatOpen = computed({ get: () => !!chatPending.value, set: (v) => { if (!v) chatPending.value = undefined } })
const moveOpen = computed({ get: () => !!ra.moveChat.value, set: (v) => { if (!v) ra.moveChat.value = undefined } })
const repoName = computed(() => ra.moveChat.value?.chat.repo?.split('/').filter(Boolean).pop() ?? 'the repo')
const projectOpen = computed({ get: () => !!projectPending.value, set: (v) => { if (!v) projectPending.value = undefined } })
const exclude = computed(() => pickerProject.value?.repos.map(r => r.path) ?? [])
</script>

<template>
  <UModal v-model:open="formOpen" :title="editing ? 'Edit project' : 'New project'">
    <template #body>
      <form id="project-form" @submit.prevent="submit">
        <div class="flex items-center gap-2">
          <IconPicker v-model="icon" label="Project icon" />
          <UInput v-model="name" placeholder="Project name" aria-label="Project name" class="flex-1" autofocus />
        </div>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="formOpen = false" />
        <UButton type="submit" form="project-form" :label="editing ? 'Save' : 'Create'" :loading="saving" :disabled="!name.trim()" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="chatOpen" title="Delete this chat?" :description="chatPending?.chat.title || 'New chat'">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="chatPending = undefined" />
        <UButton label="Delete" color="error" :loading="ra.chatDeleting.value" @click="ra.confirmDeleteChat" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="moveOpen" title="Move to worktree" :dismissible="!ra.moveBusy.value" :close="!ra.moveBusy.value">
    <template #body>
      <form id="move-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmMoveChat">
        <UInput v-model="ra.moveBranch.value" placeholder="Branch name" aria-label="Branch name" autofocus />
        <p class="text-sm text-muted">
          Creates branch <b>{{ ra.moveBranch.value.trim() }}</b> from {{ repoName }}'s current HEAD. Uncommitted changes stay in {{ repoName }}.
        </p>
        <p v-if="ra.moveError.value" role="alert" class="text-sm text-error">{{ ra.moveError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="ra.moveBusy.value" @click="moveOpen = false" />
        <UButton type="submit" form="move-form" label="Move" :loading="ra.moveBusy.value" :disabled="!ra.moveBranch.value.trim()" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="projectOpen" :title="`Delete ${projectPending?.name || 'this project'}?`" description="Only piano's record is removed. Repos stay.">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="projectPending = undefined" />
        <UButton label="Delete" color="error" :loading="ra.projectDeleting.value" @click="ra.confirmDeleteProject" />
      </div>
    </template>
  </UModal>

  <RepoPicker v-model:open="pickerOpen" :exclude="exclude" :busy="pickerBusy" @select="(path: string) => ra.addPickedRepo(path)" />
</template>
