<script setup lang="ts">
import type { ChatSummary } from '#shared/types/chat'

const props = defineProps<{ chats: ChatSummary[]; levelClass: string; label: string }>()
const route = useRoute()
const openId = computed(() => (route.path.startsWith('/chat/') ? String(route.params.id) : undefined))
const shown = computed(() => visibleChats(props.chats, openId.value).shown)
const keys = computed(() => shown.value.filter((c) => c.active).map((c) => c.id))
const { reorder } = useChats()
const { attrs, bar } = useDragSort()
const scope = computed(() => `chats:${props.label}`)
</script>

<template>
  <li v-for="c in shown" :key="c.id" :class="levelClass" v-bind="c.active ? attrs(scope, c.id, keys, reorder) : {}">
    <ChatRow :chat="c" /><DropBar :at="bar(scope, c.id)" />
  </li>
</template>
