<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

type Tool = Extract<ChatPart, { type: 'tool' }>
const props = defineProps<{ tools: Tool[]; navIds: string[]; runningIds: Set<string>; z?: string }>()
const model = defineModel<string>()
const track = useTrack()

const tool = computed(() => props.tools.find(t => t.id === model.value))
const open = computed({ get: () => !!tool.value, set: (v) => { if (!v) model.value = undefined } })
const nav = computed(() => toolNeighbors(props.navIds, model.value))
const go = (id?: string, via: 'button' | 'key' = 'button') => { if (id) { model.value = id; track(`tool-modal.nav-${via}`) } }
const args = computed(() => {
  const a = tool.value?.args
  return typeof a === 'string' ? a : JSON.stringify(a, null, 2)
})

const argView = computed(() => tool.value && argBlocks(tool.value.name, tool.value.args, tool.value.diff))
// An answered questionnaire's result already repeats the questions (with options); show them once.
const hideArgs = computed(() => out.value?.blocks[0]?.kind === 'qa')
// Finished, non-error result; live agents show as cards instead.
const out = computed(() => {
  const t = tool.value
  if (!t || t.isError || t.partial !== undefined || t.result === undefined || t.agents?.length) return
  return resultView(t.name, t.result, t.diff, t.args)
})

// Set by a child modal (subagent cards) so ←/→ don't move the parent underneath.
const childOpen = ref(false)
provide('piano:childModal', childOpen)

const content = useTemplateRef<HTMLElement>('content')
provide('piano:holdScroll', useStickToBottom(content, model).hold)
defineShortcuts({
  arrowleft: () => open.value && !childOpen.value && go(nav.value.prev, 'key'),
  arrowright: () => open.value && !childOpen.value && go(nav.value.next, 'key'),
})
</script>

<template>
  <UModal v-model:open="open" :title="tool?.name" :description="toolLabel(tool?.args)" :ui="{ overlay: z, content: `${z ?? ''} sm:max-w-5xl` }">
    <template #content="{ close }">
      <template v-if="tool">
        <div class="flex items-center gap-1.5 p-4">
          <template v-if="navIds.includes(model!)">
            <UButton icon="i-lucide-chevron-left" color="neutral" variant="ghost" aria-label="Previous tool call" :disabled="!nav.prev" @click="go(nav.prev)" />
            <UButton icon="i-lucide-chevron-right" color="neutral" variant="ghost" aria-label="Next tool call" :disabled="!nav.next" @click="go(nav.next)" />
          </template>
          <ChatToolStatus :tool="tool" :running="runningIds.has(tool.id)" />
          <span class="font-semibold text-highlighted">{{ tool.name }}</span>
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Close" class="ms-auto" @click="close" />
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div ref="content" class="space-y-2 text-xs">
            <template v-if="hideArgs" />
            <ChatToolBlocks v-else-if="argView" :blocks="argView" />
            <pre v-else-if="args && args !== '{}'" class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-muted"><ChatPathText :text="args" /></pre>
            <ChatSubagentCards v-if="tool.agents?.length" :agents="tool.agents" />
            <template v-else-if="out">
              <ChatToolBlocks :blocks="out.blocks" />
              <p v-if="out.notice" class="text-muted">{{ out.notice }}</p>
            </template>
            <pre v-else-if="tool.partial ?? tool.result" class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2" :class="tool.isError ? 'text-error' : 'text-toned'"><template v-if="tool.partial !== undefined">{{ tool.partial }}</template><ChatPathText v-else :text="String(tool.result)" /></pre>
          </div>
        </div>
      </template>
    </template>
  </UModal>
</template>
