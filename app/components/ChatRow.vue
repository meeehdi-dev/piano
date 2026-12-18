<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chat: ChatSummary; onDone?: () => unknown; indent?: string }>()
const { chatItems } = useChatMenu()
const { closeChat } = useChats()
const route = useRoute()
const sidebarOpen = useSidebarOpen()
const items = computed(() => chatItems(props.chat, props.onDone))
const title = computed(() => props.chat.title || 'New chat')
const close = async () => {
  const here = route.path === `/chat/${props.chat.id}`
  void closeChat(props.chat.id)
  if (here) await navigateTo(newChatPath(props.chat))
}
// hover-only on desktop; always visible on touch
const revealed =
  'lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
</script>

<template>
  <UContextMenu :items="items">
    <div class="group relative" :class="indent">
      <NuxtLink
        :to="`/chat/${chat.id}`"
        @click="sidebarOpen = false"
        class="flex items-center rounded-md p-2 pointer-coarse:p-2.5 after:shrink-0 after:content-[''] text-sm text-toned hover:not-aria-[current=page]:bg-elevated aria-[current=page]:bg-primary/20 aria-[current=page]:font-medium aria-[current=page]:text-highlighted"
        :class="chat.active ? 'after:w-12 pointer-coarse:after:w-14' : 'after:w-7'"
      >
        <span class="-m-0.5 flex min-w-0 flex-1 items-center gap-2 overflow-hidden p-0.5">
          <ChatStatusDot :status="chat.status" :icon="chat.icon" />
          <span class="min-w-0 truncate">{{ title }}</span>
        </span>
      </NuxtLink>
      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center" :class="revealed">
        <UTooltip v-if="chat.active" text="Close">
          <UButton
            icon="i-lucide-archive"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Close ${title}`"
            @click="close"
          />
        </UTooltip>
        <UDropdownMenu :items="items" :content="{ align: 'end' }">
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Options for ${title}`"
          />
        </UDropdownMenu>
      </div>
    </div>
  </UContextMenu>
</template>
