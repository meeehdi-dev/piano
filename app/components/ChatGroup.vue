<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chats: ChatSummary[]; levelClass: string; label: string }>()
const route = useRoute()
const openId = computed(() => (route.path.startsWith('/chat/') ? String(route.params.id) : undefined))
const vis = computed(() => visibleChats(props.chats, openId.value))
const keys = computed(() => vis.value.shown.filter((c) => c.active).map((c) => c.id))
const { reorder } = useChats()
const { attrs, bar } = useDragSort()
const scope = computed(() => `chats:${props.label}`)
const open = ref(false)
const ra = useRowActions()
const confirmId = ref<string>()
const paletteBox = ref<HTMLElement>()
async function del(c: ChatSummary) {
  await ra.deleteChat(c)
  confirmId.value = undefined
  paletteBox.value?.querySelector('input')?.focus()
}
const groups = computed(() => [
  {
    id: 'chats',
    items: props.chats.map((c) => ({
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
  <li v-for="c in vis.shown" :key="c.id" :class="levelClass" v-bind="c.active ? attrs(scope, c.id, keys, reorder) : {}">
    <ChatRow :chat="c" :siblings="keys" /><DropBar :at="bar(scope, c.id)" />
  </li>
  <li v-if="vis.hidden > 0" :class="levelClass">
    <button
      type="button"
      class="flex w-full items-center gap-2 rounded-md py-1.5 ps-2 text-xs text-muted hover:bg-elevated"
      @click="open = true"
    >
      <UIcon name="i-lucide-search" class="size-4 shrink-0" aria-hidden="true" />
      {{ vis.hidden }} more {{ vis.hidden === 1 ? 'chat' : 'chats' }}
    </button>
    <!-- UModal teleports its content, so nothing renders inside the list -->
    <UModal v-model:open="open" :title="label">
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
  </li>
</template>
