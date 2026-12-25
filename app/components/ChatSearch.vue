<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'
import type { CommandPaletteGroup } from '@nuxt/ui'
import type { PaletteItem } from '~/utils/paletteItems'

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
  if (!isTouch()) paletteBox.value?.querySelector('input')?.focus()
}
// Same lists as the sidebar: an agent's chats, or a project's chats including its worktrees.
const list = computed(() => {
  const s = chatSearch.value
  if (!s) return []
  return chats.value.filter((c) => (s.agent ? c.agent === s.agent : c.project === s.project))
})
const { agents } = useAgents()
const { projects, worktrees } = useProjects()
const settings = useSettingsModal()
const route = useRoute()
const openId = computed(() => route.params.id as string | undefined)
// After a navigation the composer takes focus; keep the modal from returning it to its trigger.
let navigated = false
const keepFocus = (e: Event) => {
  if (navigated) e.preventDefault()
  navigated = false
}
const go = (to: string) => () => {
  navigated = to !== route.fullPath
  open.value = false
  navigateTo(to)
}
const act = (label: string, icon: string, run: () => unknown) => ({
  label,
  icon,
  onSelect: () => {
    open.value = false
    run()
  },
})
const sections = [
  'general',
  'queue',
  'retry',
  'compaction',
  'instructions',
  'agents',
  'skills',
  'prompts',
  'piano',
] as const
const globalGroups = computed(() => {
  const p = paletteItems(chats.value, agents.value, projects.value, worktrees.value, openId.value)
  const link = (i: PaletteItem) => ({ ...i, onSelect: go(i.to) })
  return [
    { id: 'chats', label: 'Chats', items: p.chats.map(link) },
    { id: 'new', label: 'New chat in…', items: p.newChat.map(link) },
    {
      id: 'actions',
      label: 'Actions',
      items: [
        act('New agent', 'i-lucide-plus', () => ra.openAgentForm()),
        act('New project', 'i-lucide-folder-plus', () => ra.openProjectForm()),
        act('Settings', 'i-lucide-settings', () => settings.open()),
        ...sections.map((s) =>
          act(`Settings: ${s[0]!.toUpperCase()}${s.slice(1)}`, 'i-lucide-settings', () => settings.open(s)),
        ),
      ],
    },
  ]
})
const scopedGroups = computed(() => [
  {
    id: 'chats',
    items: list.value.map((c) => ({
      chat: c,
      label: c.title || 'New chat',
      icon: `i-lucide-${c.icon ?? 'message-square'}`,
      onSelect: go(`/chat/${c.id}`),
    })),
  },
])
const groups = computed<CommandPaletteGroup<any>[]>(() => {
  const s = chatSearch.value
  if (s?.chats) return globalGroups.value.filter((g) => g.id === 'chats')
  return s?.all ? globalGroups.value : scopedGroups.value
})
const fuse = computed(() =>
  chatSearch.value?.all || chatSearch.value?.chats ? { resultLimit: 1000 } : { fuseOptions: { shouldSort: false } },
)
// ⌘K palette, ⌃P chat switcher; each toggles and never opens over another modal/popover.
const toggle = (s: NonNullable<typeof chatSearch.value>) => {
  if (chatSearch.value) chatSearch.value = undefined
  else if (!blockingLayer()) chatSearch.value = s
}
defineShortcuts({
  meta_k: { usingInput: true, handler: () => toggle({ label: 'Search', all: true }) },
  ctrl_p: { usingInput: true, handler: () => toggle({ label: 'Switch chat', chats: true }) },
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="chatSearch?.label"
    :content="{ onOpenAutoFocus: focusFirstField, onCloseAutoFocus: keepFocus }"
  >
    <template #body>
      <div ref="paletteBox">
        <UCommandPalette
          :groups="groups"
          :placeholder="chatSearch?.all ? 'Search' : 'Search chats'"
          :fuse="fuse"
          :autofocus="!isTouch()"
          :ui="{ root: 'gap-2', viewport: 'flex flex-col gap-2', item: 'group', group: 'p-0' }"
          class="h-80"
        >
          <!-- Nuxt UI's default empty text, except for the empty chat switcher. -->
          <template #empty="{ searchTerm }">
            {{ searchTerm ? 'No matching data' : chatSearch?.chats ? 'No active chats' : 'No data' }}
          </template>
          <template #item-trailing="{ item }">
            <UPopover
              v-if="item.chat"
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
                <div class="flex max-w-xs flex-col gap-2 p-2 text-sm" @click.stop>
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
