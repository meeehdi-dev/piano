<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ChatModel } from '#shared/types/chat'

const model = defineModel<ChatModel | null>({ default: null })
const { models, defaultModel, load } = useModels()
await load()

const current = computed(() => models.value.find(m => model.value && sameModel(model.value, m)))
const levels = computed(() => selectableLevels(current.value))
const pick = (m: (typeof models.value)[number]) => {
  model.value = { provider: m.provider, modelId: m.modelId, thinkingLevel: levelFor(m, model.value?.thinkingLevel, defaultModel.value?.thinkingLevel) }
}
const setLevel = (thinkingLevel: string) => {
  if (model.value) model.value = { ...model.value, thinkingLevel }
}

const isDefault = computed(() => !!current.value && isPiDefault(current.value))
const label = computed(() => triggerLabel(current.value, model.value?.thinkingLevel) || 'Model')

const modelItem = (m: (typeof models.value)[number]): DropdownMenuItem => ({
  label: shortName(m.name),
  ...(isPiDefault(m) ? { icon: 'i-lucide-pin', srHint: ' (pi default)' } : {}),
  type: 'checkbox' as const,
  checked: current.value === m,
  onUpdateChecked: () => pick(m),
  onSelect: (e: Event) => e.preventDefault(),
})

const items = computed<DropdownMenuItem[][]>(() => {
  const { top, other } = groupModels(models.value)
  const first = top.map(modelItem)
  if (current.value && other.includes(current.value)) first.push(modelItem(current.value))
  if (other.length) first.push({ label: 'Other', icon: 'i-lucide-ellipsis', children: other.map(modelItem) })
  const groups: DropdownMenuItem[][] = [first]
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
      :icon="isDefault ? 'i-lucide-pin' : undefined"
      :title="isDefault ? 'pi default' : undefined"
      :aria-label="`Model: ${label}${isDefault ? ', pi default' : ''}`"
      :ui="{ label: 'truncate max-w-24 sm:max-w-64' }"
      :label="label"
    />
    <template #item-label="{ item }">
      {{ item.label }}<span v-if="item.srHint" class="sr-only">{{ item.srHint }}</span>
    </template>
  </UDropdownMenu>
</template>
