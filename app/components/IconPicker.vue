<script setup lang="ts">
const model = defineModel<string | null>({ default: null })
const { fallback = 'folder', label = 'Icon' } = defineProps<{ fallback?: string, label?: string }>()

const names = useState<string[]>('lucide-icons', () => [])
const items = computed(() => names.value.map(n => ({ label: n, value: n, icon: `i-lucide-${n}` })))
const load = async (open: boolean) => {
  if (!open || names.value.length) return
  names.value = await $fetch<string[]>('/api/icons').catch(() => [])
}
</script>

<template>
  <USelectMenu
    :model-value="model ?? undefined"
    :items="items"
    value-key="value"
    virtualize
    @update:model-value="model = $event ?? null"
    :aria-label="label"
    :content="{ align: 'start' }"
    variant="ghost"
    color="neutral"
    trailing-icon=""
    class="w-auto"
    :ui="{ content: 'w-56' }"
    @update:open="load"
  >
    <template #default>
      <UIcon :name="`i-lucide-${model ?? fallback}`" class="size-5" />
    </template>
  </USelectMenu>
</template>
