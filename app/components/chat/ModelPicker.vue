<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ChatModel } from '#shared/types/chat'

const model = defineModel<ChatModel | null>({ default: null })
const { models, defaultModel, load } = useModels()
await load()

const current = computed(() => models.value.find(m => model.value && sameModel(model.value, m)))
const levels = computed(() => selectableLevels(current.value))
const label = computed(() => triggerLabel(current.value, model.value?.thinkingLevel) || 'Model')

const pick = (m: (typeof models.value)[number]) => {
  model.value = { provider: m.provider, modelId: m.modelId, thinkingLevel: levelFor(m, model.value?.thinkingLevel, defaultModel.value?.thinkingLevel) }
}
const setLevel = (thinkingLevel: string) => {
  if (model.value) model.value = { ...model.value, thinkingLevel }
}

const items = computed<DropdownMenuItem[][]>(() => {
  const groups: DropdownMenuItem[][] = [models.value.map(m => ({
    label: shortName(m.name),
    type: 'checkbox' as const,
    checked: !!current.value && sameModel(model.value!, m),
    onUpdateChecked: () => pick(m),
    onSelect: (e: Event) => e.preventDefault(),
  }))]
  if (levels.value.length) {
    groups.push([{
      label: 'Thinking',
      icon: 'i-lucide-brain',
      children: levels.value.map(l => ({
        label: capitalise(l),
        type: 'checkbox' as const,
        checked: model.value?.thinkingLevel === l,
        onUpdateChecked: () => setLevel(l),
      })),
    }])
  }
  return groups
})
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'start' }">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      trailing-icon="i-lucide-chevron-down"
      aria-label="Model and thinking level"
      :ui="{ label: 'truncate max-w-32 sm:max-w-64' }"
      :label="label"
    />
  </UDropdownMenu>
</template>
