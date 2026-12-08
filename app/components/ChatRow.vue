<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chat: ChatSummary, onDone?: () => unknown, indent?: string }>()
const { chatItems } = useChatMenu()
const { closeChat } = useChats()
const { gitStats } = useProjects()
const route = useRoute()
const items = computed(() => chatItems(props.chat, props.onDone))
const title = computed(() => props.chat.title || 'New chat')
const close = async () => {
  const here = route.path === `/chat/${props.chat.id}`
  void closeChat(props.chat.id)
  if (here) await navigateTo(newChatPath(props.chat))
}
// hover-only on desktop; always visible on touch
const revealed = 'lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
</script>

<template>
  <UContextMenu :items="items">
    <div class="group relative" :class="indent">
      <NuxtLink
        :to="`/chat/${chat.id}`"
        class="flex items-center gap-2 rounded-md py-1.5 ps-2 text-sm text-toned hover:bg-elevated" :class="chat.active ? 'pe-16' : 'pe-9'"
        active-class="bg-primary/10 font-medium text-highlighted"
      >
        <ChatStatusDot :status="chat.status" :icon="chat.icon" />
        <span class="truncate">{{ title }}</span>
        <span v-if="chat.branch" class="flex min-w-0 shrink-0 items-center gap-1 text-xs text-muted">
          <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0" aria-hidden="true" /><span class="max-w-24 truncate">{{ chat.branch }}</span>
        </span>
        <GitSync v-if="chat.branch" :stat="gitStats[chat.cwd]" :cwd="chat.cwd" />
        <GitStat v-if="chat.branch" :stat="gitStats[chat.cwd]" :cwd="chat.cwd" />
        <span v-if="chat.missing" class="shrink-0 text-xs text-muted">(removed)</span>
      </NuxtLink>
      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center" :class="revealed">
        <UTooltip v-if="chat.active" text="Close">
          <UButton
            icon="i-lucide-x" color="neutral" variant="ghost" size="xs" :aria-label="`Close ${title}`"
            @click="close"
          />
        </UTooltip>
        <UDropdownMenu :items="items" :content="{ align: 'end' }">
          <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${title}`" />
        </UDropdownMenu>
      </div>
    </div>
  </UContextMenu>
</template>
