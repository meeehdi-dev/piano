<script setup lang="ts">
const props = defineProps<{ id: string }>()
const track = useTrack()
const { chats } = useChats()
const loaded = useState('chats-loaded', () => false)
const chat = computed(() => chats.value.find((c) => c.id === props.id))
const short = computed(() => props.id.slice(0, 8))
</script>

<template>
  <NuxtLink
    v-if="chat || !loaded"
    :to="`/chat/${id}`"
    @click="track('chat.mention-click')"
    :aria-label="`Open chat ${chat?.title ?? short}`"
    class="inline-flex max-w-60 align-middle"
  >
    <UBadge
      color="neutral"
      variant="soft"
      size="sm"
      :icon="`i-lucide-${chat?.icon ?? 'message-square'}`"
      class="max-w-full"
    >
      <span class="truncate">{{ chat?.title ?? short }}</span>
    </UBadge>
  </NuxtLink>
  <UTooltip v-else text="Chat not found">
    <UBadge color="neutral" variant="soft" size="sm" icon="i-lucide-message-square-dashed" class="opacity-60">
      <span>{{ short }}</span><span class="sr-only">(chat not found)</span>
    </UBadge>
  </UTooltip>
</template>
