<script setup lang="ts">
defineProps<{ title: string }>()
</script>

<template>
  <UCollapsible :default-open="true" class="rounded-lg bg-(--ui-bg-panel) p-3">
    <UButton color="neutral" variant="link" icon="i-lucide-circle-help" :label="title" class="p-0" />
    <template #content><div class="space-y-2 pt-2 text-sm text-muted"><slot /></div></template>
  </UCollapsible>
</template>
