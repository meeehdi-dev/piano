<script setup lang="ts">
import { DETACHED } from '#shared/types/project'
// Mounted once in the default layout; state comes from useRowActions.
const ra = useRowActions()
const { chats } = useChats()
const { chatPending, projectPending } = ra
const { projects } = useProjects()
const { agents } = useAgents()
const chatOpen = computed({
  get: () => !!chatPending.value,
  set: (v) => {
    if (!v) chatPending.value = undefined
  },
})
const moveOpen = computed({
  get: () => !!ra.moveChat.value,
  set: (v) => {
    if (!v) ra.moveChat.value = undefined
  },
})
// Kept while the dialog fades out, so its text does not flip.
const archiving = ref(false)
watch(chatPending, (p) => {
  if (p) archiving.value = !!p.archive
})
const { confirmArchive } = useChatMenu()
const terminalWarning = 'A terminal is still open in it. The terminal will end.'
// The live row, not the dialog's snapshot: a shell may start or end while the dialog is open.
const hasTerminal = (c?: { id: string }) => !!chats.value.find((x) => x.id === c?.id)?.terminal
const projectName = (path?: string) => projects.value.find((p) => p.path === path)?.name ?? 'the project'
const repoName = computed(() => projectName(ra.moveChat.value?.chat.project))
const closeWtOpen = computed({
  get: () => !!ra.closeWtChat.value,
  set: (v) => {
    if (!v) ra.closeWtChat.value = undefined
  },
})
const closeWtRepo = computed(() => projectName(ra.closeWtPlace.value?.project))
const closeWtCount = computed(() => ra.closeWtChat.value?.all?.length ?? 1)
const closeWtMissing = computed(() => !!ra.closeWtPlace.value?.missing)
const closeWtNoChat = computed(() => !!ra.closeWtChat.value && !ra.closeWtChat.value.chat)
const closeWtDetached = computed(() => ra.closeWtPlace.value?.branch === DETACHED)
const closeWtN = computed(() => {
  const cwd = ra.closeWtPlace.value?.cwd
  return cwd ? chats.value.filter((x) => x.cwd === cwd).length : 1
})
const closeWtTrash = computed(() => !closeWtMissing.value && ra.closeWtMode.value === 'trash')
const closeWtModes = computed(() => [
  {
    value: 'move',
    label: `Move this chat back to ${closeWtRepo.value}`,
    description: closeWtN.value > 1 ? `${closeWtN.value - 1} other chats in this worktree` : undefined,
    disabled: closeWtN.value > 1,
  },
  { value: 'trash', label: `Trash all ${closeWtN.value} chats in this worktree` },
])
const closeWtD = computed(() => ra.closeWtDiscard.value)
const closeWtDiscard = computed(() => !closeWtMissing.value && (closeWtD.value.notMerged || closeWtD.value.files > 0))
const editOpen = computed({
  get: () => !!ra.editChat.value,
  set: (v) => {
    if (!v) ra.editChat.value = undefined
  },
})
const moveToOpen = computed({
  get: () => !!ra.moveToChat.value,
  set: (v) => {
    if (!v) ra.moveToChat.value = undefined
  },
})
const agentOpen = computed({
  get: () => !!ra.agentPending.value,
  set: (v) => {
    if (!v) ra.agentPending.value = undefined
  },
})
const targets = computed(() => {
  const cur = ra.moveToChat.value?.chat.cwd
  const bucket = agents.value.filter(isSidebarAgent).map((a) => ({ label: a.name, value: a.folder }))
  const group = projects.value.map((p) => ({ label: p.name, value: p.path }))
  return [bucket, group].map((g) => g.filter((t) => t.value && t.value !== cur)).filter((g) => g.length)
})
const targetLabel = computed(
  () => targets.value.flat().find((t) => t.value === ra.moveToTarget.value)?.label ?? 'the target',
)
const projectOpen = computed({
  get: () => !!projectPending.value,
  set: (v) => {
    if (!v) projectPending.value = undefined
  },
})
</script>

<template>
  <UModal
    v-model:open="chatOpen"
    :title="archiving ? 'Close this chat?' : 'Delete this chat?'"
    :description="archiving ? terminalWarning : chatPending?.chat.title || 'New chat'"
  >
    <template v-if="!archiving && hasTerminal(chatPending?.chat)" #body>
      <p class="text-sm text-warning">{{ terminalWarning }}</p>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="chatPending = undefined" />
        <UButton v-if="archiving" label="Close chat" @click="confirmArchive" />
        <UButton v-else label="Delete" color="error" :loading="ra.chatDeleting.value" @click="ra.confirmDeleteChat" />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="moveOpen"
    title="Move to worktree"
    :dismissible="!ra.moveBusy.value"
    :close="!ra.moveBusy.value"
  >
    <template #body>
      <form id="move-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmMoveChat">
        <UInput v-model="ra.moveBranch.value" placeholder="Branch name" aria-label="Branch name" />
        <p class="text-sm text-muted">
          Creates branch <b>{{ ra.moveBranch.value.trim() }}</b> from {{ repoName }}'s current HEAD. Uncommitted changes
          stay in {{ repoName }}.
        </p>
        <p v-if="hasTerminal(ra.moveChat.value?.chat)" class="text-sm text-warning">{{ terminalWarning }}</p>
        <p v-if="ra.moveError.value" role="alert" class="text-sm text-error">{{ ra.moveError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="soft"
          :disabled="ra.moveBusy.value"
          @click="moveOpen = false"
        />
        <UButton
          type="submit"
          form="move-form"
          label="Move"
          :loading="ra.moveBusy.value"
          :disabled="!ra.moveBranch.value.trim()"
        />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="closeWtOpen"
    :title="closeWtMissing ? 'Move back to project' : 'Close worktree'"
    :dismissible="!ra.closeWtBusy.value"
    :close="!ra.closeWtBusy.value"
  >
    <template #body>
      <div class="flex flex-col gap-2">
        <URadioGroup
          v-if="!closeWtMissing && !closeWtNoChat"
          v-model="ra.closeWtMode.value"
          :items="closeWtModes"
          :disabled="ra.closeWtBusy.value"
          legend="What happens to the chats"
        />
        <p class="text-sm text-muted">
          <template v-if="closeWtNoChat">
            Removes worktree <b>{{ ra.closeWtPlace.value?.cwd }}</b> (ignored files in it, like node_modules and .env,
            are deleted)<template v-if="!closeWtDetached"
              >, deletes branch <b>{{ ra.closeWtPlace.value?.branch }}</b></template
            >.
          </template>
          <template v-else-if="closeWtTrash">
            Removes worktree <b>{{ ra.closeWtPlace.value?.cwd }}</b> (ignored files in it, like node_modules and .env,
            are deleted)<template v-if="!closeWtDetached"
              >, deletes branch <b>{{ ra.closeWtPlace.value?.branch }}</b></template
            >, and moves {{ closeWtN === 1 ? 'its chat' : `all ${closeWtN} chats` }} to the Trash. Nothing is moved
            back.
          </template>
          <template v-else-if="!closeWtMissing">
            Removes worktree <b>{{ ra.closeWtPlace.value?.cwd }}</b> (ignored files in it, like node_modules and .env,
            are deleted)<template v-if="!closeWtDetached"
              >, deletes branch <b>{{ ra.closeWtPlace.value?.branch }}</b></template
            >, and moves this chat back to <b>{{ closeWtRepo }}</b>. The old session goes to the Trash.
          </template>
          <template v-else>
            The worktree folder is gone.
            {{ closeWtCount > 1 ? `Moves ${closeWtCount} chats back to` : 'Moves this chat back to' }}
            <b>{{ closeWtRepo }}</b>. The old {{ closeWtCount > 1 ? 'sessions go' : 'session goes' }} to the Trash.
          </template>
        </p>
        <p v-if="closeWtDiscard" role="alert" class="text-sm text-error">
          <template v-if="closeWtD.notMerged && closeWtDetached"
            >HEAD is detached. Commits that are not on any branch will be lost</template
          >
          <template v-else-if="closeWtD.notMerged"
            >Branch <b>{{ ra.closeWtPlace.value?.branch }}</b> is not merged</template
          >
          <template v-if="closeWtD.notMerged && closeWtD.files > 0 && !closeWtDetached"> and </template>
          <template v-if="closeWtD.notMerged && closeWtD.files > 0 && closeWtDetached">. The worktree </template>
          <template v-if="closeWtD.files > 0"
            ><template v-if="!closeWtD.notMerged">The worktree </template>has {{ closeWtD.files }} uncommitted
            {{ closeWtD.files === 1 ? 'file' : 'files' }}</template
          >.
          <template v-if="!(closeWtDetached && closeWtD.files === 0)"
            >They will be lost: the worktree is force-removed<template v-if="!closeWtDetached">
              and the branch is deleted with -D</template
            >.</template
          >
        </p>
        <p v-if="ra.closeWtError.value" role="alert" class="text-sm text-error">{{ ra.closeWtError.value }}</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="soft"
          :disabled="ra.closeWtBusy.value"
          @click="closeWtOpen = false"
        />
        <UButton
          :label="closeWtMissing ? 'Move back' : closeWtDiscard ? 'Discard and close' : 'Close worktree'"
          :color="closeWtMissing ? 'primary' : 'error'"
          :loading="ra.closeWtBusy.value"
          @click="ra.confirmCloseWorktree"
        />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="editOpen" title="Edit chat" :dismissible="!ra.editSaving.value">
    <template #body>
      <form id="edit-chat-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmEditChat">
        <div class="flex items-center gap-2">
          <IconPicker v-model="ra.editIcon.value" label="Chat icon" fallback="message-square" />
          <UInput v-model="ra.editName.value" required placeholder="Chat name" aria-label="Chat name" class="flex-1" />
          <UTooltip text="Regenerate with the small model">
            <UButton
              icon="i-lucide-sparkles"
              color="neutral"
              variant="soft"
              aria-label="Regenerate name and icon"
              :loading="ra.editSuggesting.value"
              :aria-busy="ra.editSuggesting.value"
              @click="ra.regenerate"
            />
          </UTooltip>
        </div>
        <p v-if="ra.editError.value" role="alert" class="text-sm text-error">{{ ra.editError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="soft"
          :disabled="ra.editSaving.value"
          @click="editOpen = false"
        />
        <UButton
          type="submit"
          form="edit-chat-form"
          label="Save"
          :loading="ra.editSaving.value"
          :disabled="!ra.editName.value.trim()"
        />
      </div>
    </template>
  </UModal>

  <UModal v-model:open="moveToOpen" title="Move to…" :dismissible="!ra.moveToBusy.value" :close="!ra.moveToBusy.value">
    <template #body>
      <form id="moveto-form" class="flex flex-col gap-2" @submit.prevent="ra.confirmMoveTo">
        <USelectMenu
          v-model="ra.moveToTarget.value"
          :items="targets"
          value-key="value"
          placeholder="Choose a target"
          aria-label="Move target"
          class="w-full"
        />
        <p class="text-sm text-muted">
          Forks this chat into <b>{{ targetLabel }}</b> with pi's --fork: new chat id, full history kept, future tool
          calls run there. The old session file goes to the Trash.
        </p>
        <p v-if="hasTerminal(ra.moveToChat.value?.chat)" class="text-sm text-warning">{{ terminalWarning }}</p>
        <p v-if="ra.moveToError.value" role="alert" class="text-sm text-error">{{ ra.moveToError.value }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="soft"
          :disabled="ra.moveToBusy.value"
          @click="moveToOpen = false"
        />
        <UButton
          type="submit"
          form="moveto-form"
          label="Move"
          :loading="ra.moveToBusy.value"
          :disabled="!ra.moveToTarget.value"
        />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="projectOpen"
    :title="`Delete ${projectPending?.name || 'this project'}?`"
    description="Only piano's record is removed. The folder stays."
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="projectPending = undefined" />
        <UButton label="Delete" color="error" :loading="ra.projectDeleting.value" @click="ra.confirmDeleteProject" />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="agentOpen"
    :title="`Delete ${ra.agentPending.value?.name || 'this agent'}?`"
    description="Only the agent file is removed. Its folder, AGENTS.md and chats stay."
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="ra.agentPending.value = undefined" />
        <UButton label="Delete" color="error" :loading="ra.agentDeleting.value" @click="ra.confirmDeleteAgent" />
      </div>
    </template>
  </UModal>
</template>
