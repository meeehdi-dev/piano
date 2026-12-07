<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chat: ChatSummary, onDone?: () => unknown, indent?: string }>()
const { chatItems, askDeleteChat } = useChatMenu()
const items = computed(() => chatItems(props.chat, props.onDone))
const flat = computed(() => items.value.flat())
const title = computed(() => props.chat.title || 'New chat')
const revealed = 'lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100'
</script>

<template>
  <UContextMenu :items="items">
    <div class="group relative" :class="indent">
      <NuxtLink
        :to="`/chat/${chat.id}`"
        class="flex items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm text-toned hover:bg-elevated"
        active-class="bg-primary/10 font-medium text-highlighted"
      >
        <ChatStatusDot :status="chat.status" :icon="chat.icon" />
        <span class="truncate">{{ title }}</span>
        <span v-if="chat.branch" class="flex min-w-0 shrink-0 items-center gap-1 text-xs text-muted">
          <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0" aria-hidden="true" /><span class="max-w-24 truncate">{{ chat.branch }}</span>
        </span>
        <span v-if="chat.missing" class="shrink-0 text-xs text-muted">(removed)</span>
      </NuxtLink>
      <UDropdownMenu v-if="flat.length > 1" :items="items" :content="{ align: 'end' }">
        <UButton
          icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${title}`"
          class="absolute end-1 top-1/2 -translate-y-1/2 lg:data-[state=open]:opacity-100" :class="revealed"
        />
      </UDropdownMenu>
      <UTooltip v-else :text="`Delete ${title}`">
        <UButton
          icon="i-lucide-trash-2" color="neutral" variant="ghost" size="xs" :aria-label="`Delete ${title}`"
          class="absolute end-1 top-1/2 -translate-y-1/2" :class="revealed"
          @click="askDeleteChat(chat, onDone)"
        />
      </UTooltip>
    </div>
  </UContextMenu>
</template>
