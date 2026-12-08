<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chats: ChatSummary[], levelClass: string, label: string, searchOnly?: boolean }>()
const route = useRoute()
const openId = computed(() => route.path.startsWith('/chat/') ? String(route.params.id) : undefined)
const vis = computed(() => visibleChats(props.chats, openId.value))
const open = ref(false)
const groups = computed(() => [{
  id: 'chats',
  items: props.chats.map(c => ({
    label: c.title || 'New chat',
    icon: `i-lucide-${c.icon ?? 'message-square'}`,
    onSelect: () => { open.value = false; navigateTo(`/chat/${c.id}`) },
  })),
}])
</script>

<template>
  <li v-for="c in searchOnly ? [] : vis.shown" :key="c.id" :class="levelClass"><ChatRow :chat="c" /></li>
  <li v-if="chats.length" :class="levelClass">
    <button
      type="button" class="flex w-full items-center gap-2 rounded-md py-1.5 ps-2 text-xs text-muted hover:bg-elevated"
      @click="open = true"
    >
      <UIcon name="i-lucide-search" class="size-4 shrink-0" aria-hidden="true" />
      {{ vis.hidden > 0 ? `${vis.hidden} more ${vis.hidden === 1 ? 'chat' : 'chats'}` : 'Search chats' }}
    </button>
    <!-- UModal teleports its content, so nothing renders inside the list -->
    <UModal v-model:open="open" :title="label">
      <template #body>
        <UCommandPalette :groups="groups" placeholder="Search chats" :fuse="{ fuseOptions: { shouldSort: false } }" class="h-80 -m-4" />
      </template>
    </UModal>
  </li>
</template>
