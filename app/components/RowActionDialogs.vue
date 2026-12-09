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
      await navigateTo(`/?project=${p.id}`)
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
const closeWtOpen = computed({ get: () => !!ra.closeWtChat.value, set: (v) => { if (!v) ra.closeWtChat.value = undefined } })
const closeWtRepo = computed(() => ra.closeWtChat.value?.chat.repo ?? 'the repo')
const closeWtMissing = computed(() => !!ra.closeWtChat.value?.chat.missing)
const editOpen = computed({ get: () => !!ra.editChat.value, set: (v) => { if (!v) ra.editChat.value = undefined } })
const moveToOpen = computed({ get: () => !!ra.moveToChat.value, set: (v) => { if (!v) ra.moveToChat.value = undefined } })
const { projects } = useProjects()
const { agents } = useAgents()
const agentOpen = computed({ get: () => !!ra.agentPending.value, set: (v) => { if (!v) ra.agentPending.value = undefined } })
const targets = computed(() => {
  const cur = ra.moveToChat.value?.chat.cwd
  const bucket = agents.value.length ? agents.value.map(a => ({ label: a.name, value: a.cwd })) : ra.chatsCwd.value ? [{ label: 'General', value: ra.chatsCwd.value }] : [] // fallback only before the agent list loads
  const groups = projects.value.map(p => [
    { label: `${p.name} (no repo)`, value: p.cwd },
    ...p.repos.map(r => ({ label: `${p.name} / ${r.name}`, value: r.path })),
  ])
  return [bucket, ...groups].map(g => g.filter(t => t.value && t.value !== cur)).filter(g => g.length)
})
const targetLabel = computed(() => targets.value.flat().find(t => t.value === ra.moveToTarget.value)?.label ?? 'the target')
const projectOpen = computed({ get: () => !!projectPending.value, set: (v) => { if (!v) projectPending.value = undefined } })
const repoOpen = computed({ get: () => !!ra.repoPending.value, set: (v) => { if (!v) ra.repoPending.value = undefined } })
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

  <UModal v-model:open="closeWtOpen" :title="closeWtMissing ? 'Move back to repo' : 'Close worktree'" :dismissible="!ra.closeWtBusy.value" :close="!ra.closeWtBusy.value">
    <template #body>
      <div class="flex flex-col gap-2">
        <p class="text-sm text-muted">
          <template v-if="!closeWtMissing">
            Removes worktree <b>{{ ra.closeWtChat.value?.chat.cwd }}</b> (ignored files in it, like node_modules and .env, are deleted), deletes branch <b>{{ ra.closeWtChat.value?.chat.branch }}</b>, and moves this chat back to <b>{{ closeWtRepo }}</b>. The old session goes to the Trash.
          </template>
          <template v-else>
            The worktree folder is gone. Moves this chat back to <b>{{ closeWtRepo }}</b>. The old session goes to the Trash.
          </template>
        </p>
        <p v-if="ra.closeWtError.value" role="alert" class="text-sm text-error">{{ ra.closeWtError.value }}</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="ra.closeWtBusy.value" @click="closeWtOpen = false" />
        <UButton :label="closeWtMissing ? 'Move back' : 'Close worktree'" :color="closeWtMissing ? 'primary' : 'error'" :loading="ra.closeWtBusy.value" @click="ra.confirmCloseWorktree" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="editOpen" title="Edit chat" :dismissible="!ra.editSaving.value">
    <template #body>
      <form id="edit-chat-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmEditChat">
        <div class="flex items-center gap-2">
          <IconPicker v-model="ra.editIcon.value" label="Chat icon" fallback="message-square" />
          <UInput v-model="ra.editName.value" required placeholder="Chat name" aria-label="Chat name" class="flex-1" autofocus />
          <UTooltip text="Regenerate with the small model">
            <UButton icon="i-lucide-sparkles" color="neutral" variant="soft" aria-label="Regenerate name and icon" :loading="ra.editSuggesting.value" :aria-busy="ra.editSuggesting.value" @click="ra.regenerate" />
          </UTooltip>
        </div>
        <p v-if="ra.editError.value" role="alert" class="text-sm text-error">{{ ra.editError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="ra.editSaving.value" @click="editOpen = false" />
        <UButton type="submit" form="edit-chat-form" label="Save" :loading="ra.editSaving.value" :disabled="!ra.editName.value.trim()" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="moveToOpen" title="Move to…" :dismissible="!ra.moveToBusy.value" :close="!ra.moveToBusy.value">
    <template #body>
      <form id="moveto-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmMoveTo">
        <USelectMenu v-model="ra.moveToTarget.value" :items="targets" value-key="value" placeholder="Choose a target" aria-label="Move target" class="w-full" />
        <p class="text-sm text-muted">
          Forks this chat into <b>{{ targetLabel }}</b> with pi's --fork: new chat id, full history kept, future tool calls run there. The old session file goes to the Trash.
        </p>
        <p v-if="ra.moveToError.value" role="alert" class="text-sm text-error">{{ ra.moveToError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" :disabled="ra.moveToBusy.value" @click="moveToOpen = false" />
        <UButton type="submit" form="moveto-form" label="Move" :loading="ra.moveToBusy.value" :disabled="!ra.moveToTarget.value" />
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

  <UModal v-model:open="repoOpen" :title="`Remove ${ra.repoPending.value?.path.split('/').pop() || 'this repo'} from ${ra.repoPending.value?.project.name || 'the project'}?`" description="Only piano's record is removed. The folder and its chats stay.">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="ra.repoPending.value = undefined" />
        <UButton label="Remove" color="error" :loading="ra.repoRemoving.value" @click="ra.confirmRemoveRepo" />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="agentOpen" :title="`Delete ${ra.agentPending.value?.name || 'this agent'}?`" description="Only piano's record is removed. The folder, its AGENTS.md and its chats stay.">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="ra.agentPending.value = undefined" />
        <UButton label="Delete" color="error" :loading="ra.agentDeleting.value" @click="ra.confirmDeleteAgent" />
      </div>
    </template>
  </UModal>

  <AgentForm />

  <RepoPicker v-model:open="pickerOpen" :exclude="exclude" :busy="pickerBusy" @select="(path: string) => ra.addPickedRepo(path)" />
</template>
