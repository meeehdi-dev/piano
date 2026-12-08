<script setup lang="ts">
import type { ChatPart } from '#shared/types/chat'

type Tool = Extract<ChatPart, { type: 'tool' }>
const props = defineProps<{ tools: Tool[]; navIds: string[]; runningIds: Set<string> }>()
const model = defineModel<string>()

const tool = computed(() => props.tools.find(t => t.id === model.value))
const open = computed({ get: () => !!tool.value, set: (v) => { if (!v) model.value = undefined } })
const nav = computed(() => toolNeighbors(props.navIds, model.value))
const go = (id?: string) => { if (id) model.value = id }
const args = computed(() => {
  const a = tool.value?.args
  return typeof a === 'string' ? a : JSON.stringify(a, null, 2)
})

const steps = computed(() => tool.value?.name === 'subagent' ? subagentSteps(tool.value.args) : undefined)

const content = useTemplateRef<HTMLElement>('content')
useStickToBottom(content, model)
defineShortcuts({
  arrowleft: () => open.value && go(nav.value.prev),
  arrowright: () => open.value && go(nav.value.next),
})
</script>

<template>
  <UModal v-model:open="open" :title="tool?.name" :description="toolLabel(tool?.args)" :ui="{ content: 'sm:max-w-5xl' }">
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
            <div v-if="steps" class="space-y-3">
              <div v-for="(st, i) in steps" :key="i" class="space-y-1">
                <div><span class="font-semibold text-highlighted">{{ st.agent }}</span><span v-if="st.mode" class="ms-2 text-muted">{{ st.mode }}</span></div>
                <div class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-toned">{{ st.task }}</div>
              </div>
            </div>
            <pre v-else-if="args && args !== '{}'" class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-muted">{{ args }}</pre>
            <ChatSubagentCards v-if="tool.agents?.length" :agents="tool.agents" />
            <pre v-else-if="tool.partial ?? tool.result" class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2" :class="tool.isError ? 'text-error' : 'text-toned'">{{ tool.partial ?? tool.result }}</pre>
          </div>
        </div>
      </template>
    </template>
  </UModal>
</template>
