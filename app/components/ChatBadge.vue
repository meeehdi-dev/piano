<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

// A live (running/blocked) or unread chat inside a collapsed branch: opens it directly.
// `inBucket`: listed under General (see chatKeys).
const props = defineProps<{ chat: ChatSummary, inBucket?: boolean }>()
const title = computed(() => props.chat.title || 'New chat')
const { projects } = useProjects()
const { expand } = useTreeCollapse()
// Explicit expand: the layout's open-chat watcher skips it when the chat's branch keys match the open chat's.
const open = () => {
  expand(chatKeys(props.chat, projects.value, props.inBucket))
  void navigateTo(`/chat/${props.chat.id}`)
}
</script>

<template>
  <UTooltip :text="title" ignore-non-keyboard-focus>
    <!-- A button, not a link: it sits inside the row's link. -->
    <button
      type="button" :aria-label="`Open ${title}`"
      class="flex h-6 shrink-0 items-center rounded-md bg-(--ui-bg-base) px-1.5 hover:bg-elevated"
      @click.stop.prevent="open"
    >
      <ChatStatusDot :status="chat.status" :icon="chat.icon" />
    </button>
  </UTooltip>
</template>
