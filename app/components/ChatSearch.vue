<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

// Mounted once in the default layout; opened from an agent's or project's menu ("Search chats").
const ra = useRowActions()
const { chatSearch } = ra
const { chats } = useChats()
const open = computed({
  get: () => !!chatSearch.value,
  set: (v) => {
    if (!v) chatSearch.value = undefined
  },
})
const confirmId = ref<string>()
const paletteBox = ref<HTMLElement>()
async function del(c: ChatSummary) {
  await ra.deleteChat(c)
  confirmId.value = undefined
  paletteBox.value?.querySelector('input')?.focus()
}
// Same lists as the sidebar: an agent's chats, or a project's chats including its worktrees.
const list = computed(() => {
  const s = chatSearch.value
  if (!s) return []
  return chats.value.filter((c) => (s.agent ? c.agent === s.agent : c.project === s.project))
})
const groups = computed(() => [
  {
    id: 'chats',
    items: list.value.map((c) => ({
      chat: c,
      label: c.title || 'New chat',
      icon: `i-lucide-${c.icon ?? 'message-square'}`,
      onSelect: () => {
        open.value = false
        navigateTo(`/chat/${c.id}`)
      },
    })),
  },
])
</script>

<template>
  <UModal v-model:open="open" :title="chatSearch?.label">
    <template #body>
      <div ref="paletteBox">
        <UCommandPalette
          :groups="groups"
          placeholder="Search chats"
          :fuse="{ fuseOptions: { shouldSort: false } }"
          :ui="{ item: 'group' }"
          class="h-80 -m-4"
        >
          <template #item-trailing="{ item }">
            <UPopover
              :open="confirmId === item.chat.id"
              :dismissible="!ra.chatDeleting.value"
              :content="{ side: 'left', align: 'center' }"
              @update:open="(v) => (confirmId = v ? item.chat.id : undefined)"
            >
              <UButton
                icon="i-lucide-trash-2"
                color="error"
                variant="ghost"
                size="xs"
                :aria-label="`Delete ${item.label}`"
                :class="
                  confirmId === item.chat.id
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 focus-visible:opacity-100'
                "
                @click.stop
                @keydown.enter.stop
                @keydown.space.stop
              />
              <template #content>
                <div class="flex max-w-xs flex-col gap-2 p-3 text-sm" @click.stop>
                  <p>Delete this chat?</p>
                  <div class="flex justify-end gap-2">
                    <UButton
                      color="neutral"
                      variant="soft"
                      size="sm"
                      :disabled="ra.chatDeleting.value"
                      @click="confirmId = undefined"
                      >Cancel</UButton
                    >
                    <UButton color="error" size="sm" :loading="ra.chatDeleting.value" @click="del(item.chat)"
                      >Delete</UButton
                    >
                  </div>
                </div>
              </template>
            </UPopover>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UModal>
</template>
