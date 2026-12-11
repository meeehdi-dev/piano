<script setup lang="ts">
import { parseAttachmentPath } from '#shared/utils/attachments'

const props = defineProps<{ path: string }>()
const file = computed(() => parseAttachmentPath(props.path) ?? { path: props.path, name: props.path, image: false })
const missing = computed(() => useFileState(() => props.path).value === 'missing')
</script>

<template>
  <UTooltip :text="missing ? 'File missing' : path">
    <UBadge
      :color="missing ? 'error' : 'neutral'"
      variant="soft"
      :icon="missing ? 'i-lucide-triangle-alert' : file.image ? 'i-lucide-image' : 'i-lucide-paperclip'"
      :label="file.name"
      class="max-w-full align-middle"
    />
  </UTooltip>
</template>
