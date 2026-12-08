<script setup lang="ts">
import type { Attachment } from '#shared/utils/attachments'

const props = defineProps<{ file: Attachment }>()
const missing = computed(() => useFileState(() => props.file.path).value === 'missing')
</script>

<template>
  <UTooltip :text="missing ? 'File missing' : file.path">
    <UBadge
      :color="missing ? 'error' : 'neutral'"
      variant="soft"
      :icon="missing ? 'i-lucide-triangle-alert' : file.image ? 'i-lucide-image' : 'i-lucide-paperclip'"
      :label="file.name"
      class="max-w-full"
    />
  </UTooltip>
</template>
