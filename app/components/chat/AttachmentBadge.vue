<script setup lang="ts">
import { parseAttachmentPath } from '#shared/utils/attachments'

const props = defineProps<{ path: string }>()
const file = computed(() => parseAttachmentPath(props.path) ?? { path: props.path, name: props.path, image: false })
const missing = computed(() => useFileState(() => props.path).value === 'missing')
const open = ref(false)
</script>

<template>
  <UTooltip :text="missing ? 'File missing' : path">
    <!-- Images open letterboxed; other files download from the uploads endpoint. -->
    <UButton
      :color="missing ? 'error' : 'neutral'"
      variant="soft"
      size="xs"
      :icon="missing ? 'i-lucide-triangle-alert' : file.image ? 'i-lucide-image' : 'i-lucide-paperclip'"
      :label="file.name"
      :disabled="missing"
      :to="!missing && !file.image ? uploadUrl(path) : undefined"
      :target="!missing && !file.image ? '_blank' : undefined"
      class="max-w-full align-middle"
      :class="!missing && 'bg-(--ui-bg-panel) hover:bg-elevated'"
      @click="file.image && !missing && (open = true)"
    />
  </UTooltip>
  <UModal v-if="file.image" v-model:open="open" :title="file.name" :description="path" :ui="{ content: 'sm:max-w-5xl' }">
    <template #body>
      <div class="flex h-[70vh] items-center justify-center overflow-hidden rounded-md bg-black">
        <img :src="uploadUrl(path)" :alt="file.name" class="max-h-full max-w-full object-contain">
      </div>
    </template>
  </UModal>
</template>
