<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

const props = defineProps<{ tools: Array<Extract<ChatPart, { type: 'tool' }>>; running?: boolean }>()
const root = useTemplateRef<HTMLElement>('root')
const { stuck, below, stick } = useStickToBottom(root, computed(() => props.tools[0]?.id))
</script>

<template>
  <div>
  <div ref="root" class="space-y-2">
    <div v-if="!tools.length" class="flex items-center justify-center gap-1.5 text-center text-sm text-muted">
      <UIcon name="i-lucide-inbox" class="size-4 shrink-0" aria-hidden="true" />
      <p>No tool calls since your last message.</p>
    </div>
    <section v-for="t in tools" :key="t.id" class="space-y-2 rounded-lg bg-(--ui-bg-panel) p-3">
      <div class="flex items-center gap-2 text-sm">
        <UIcon v-if="running && t.result === undefined" name="i-lucide-loader-circle" class="size-4 shrink-0 animate-spin text-warning motion-reduce:animate-none" aria-label="Running" />
        <UIcon v-else-if="t.isError" name="i-lucide-x" class="size-4 shrink-0 text-error" aria-label="Failed" />
        <UIcon v-else name="i-lucide-check" class="size-4 shrink-0 text-success" aria-label="Done" />
        <span class="font-semibold text-highlighted">{{ t.name }}</span>
        <span class="min-w-0 truncate text-muted">{{ toolLabel(t.args) }}</span>
      </div>
      <ChatSubagentCards v-if="t.agents?.length" :agents="t.agents" />
      <!-- flex-col-reverse keeps the newest output in view while it grows -->
      <div v-else-if="t.partial ?? t.result" class="flex max-h-40 flex-col-reverse overflow-auto rounded-md bg-(--ui-bg-base)">
        <pre class="whitespace-pre-wrap break-words p-2 text-xs" :class="t.isError ? 'text-error' : 'text-toned'">{{ t.partial ?? t.result }}</pre>
      </div>
    </section>
  </div>
  <!-- h-0 so the sticky button takes no room; it floats above the scroller's bottom edge -->
  <div v-if="!stuck && below" class="pointer-events-none sticky bottom-2 flex h-0 justify-center">
    <UButton class="pointer-events-auto -translate-y-full rounded-full shadow-xl shadow-black/10 dark:shadow-black/50" icon="i-lucide-arrow-down" color="neutral" variant="soft" aria-label="Jump to latest tool" @click="stick()" />
  </div>
  </div>
</template>
