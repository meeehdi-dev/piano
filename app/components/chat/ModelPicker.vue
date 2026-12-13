<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ChatModel } from '#shared/types/chat'

const model = defineModel<ChatModel | null>({ default: null })
const { models, defaultModel, load } = useModels()
await load()

const current = computed(() => models.value.find((m) => model.value && sameModel(model.value, m)))
const levels = computed(() => selectableLevels(current.value))
const pick = (m: (typeof models.value)[number]) => {
  model.value = {
    provider: m.provider,
    modelId: m.modelId,
    thinkingLevel: levelFor(m, model.value?.thinkingLevel, defaultModel.value?.thinkingLevel),
  }
}
const setLevel = (thinkingLevel: string) => {
  if (model.value) model.value = { ...model.value, thinkingLevel }
}

const isDefault = computed(() => !!current.value && isPiDefault(current.value))
const label = computed(() => (current.value && shortName(current.value.name)) || 'Model')
const level = computed(() => capitalise(model.value?.thinkingLevel ?? ''))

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
  return [first]
})

const levelItems = computed<DropdownMenuItem[]>(() =>
  levels.value.map((l) => ({
    label: capitalise(l),
    type: 'checkbox' as const,
    checked: model.value?.thinkingLevel === l,
    onUpdateChecked: () => setLevel(l),
    onSelect: (e: Event) => e.preventDefault(),
  })),
)
</script>

<template>
  <div class="flex gap-1">
    <UDropdownMenu :items="items" :content="{ align: 'start' }">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-cpu"
        trailing-icon="i-lucide-chevron-down"
        :title="isDefault ? 'pi default' : undefined"
        :aria-label="`Model: ${label}${isDefault ? ', pi default' : ''}`"
        :ui="{ label: 'truncate max-w-24 sm:max-w-64', trailingIcon: 'max-sm:hidden' }"
        :label="label"
      />
      <template #item-label="{ item }">
        {{ item.label }}<span v-if="item.srHint" class="sr-only">{{ item.srHint }}</span>
      </template>
    </UDropdownMenu>
    <UDropdownMenu v-if="levels.length" :items="levelItems" :content="{ align: 'start' }">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-brain"
        trailing-icon="i-lucide-chevron-down"
        :aria-label="`Thinking: ${level}`"
        :ui="{ trailingIcon: 'max-sm:hidden' }"
        :label="level"
      />
    </UDropdownMenu>
  </div>
</template>
