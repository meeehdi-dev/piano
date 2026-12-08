<script setup lang="ts">
defineProps<{ expanded: boolean }>()
</script>

<template>
  <UButton
    :icon="expanded ? 'i-lucide-panel-right-close' : 'i-lucide-panel-right-open'"
    color="neutral" variant="ghost"
    :aria-label="expanded ? 'Collapse tools' : 'Expand tools'"
    :aria-expanded="expanded" aria-controls="dashboard-sidebar-tools"
  />
</template>
