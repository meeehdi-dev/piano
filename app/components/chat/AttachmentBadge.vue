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
  <UModal
    v-if="file.image"
    v-model:open="open"
    :title="file.name"
    :ui="{
      content: 'sm:max-w-5xl',
      header: 'gap-3 pt-5 pb-4',
      wrapper: 'min-w-0 flex-1 pe-4',
      description: 'mt-1.5',
      close: 'static',
    }"
  >
    <template #description><CopyPath :path="path" dir /></template>
    <template #actions>
      <UButton
        :to="uploadUrl(path)"
        target="_blank"
        icon="i-lucide-external-link"
        label="Open"
        aria-label="Open in new tab"
        color="neutral"
        variant="soft"
        size="sm"
      />
    </template>
    <template #body>
      <div class="flex h-[70vh] items-center justify-center overflow-hidden rounded-md bg-black">
        <img :src="uploadUrl(path)" :alt="file.name" class="max-h-full max-w-full object-contain" />
      </div>
    </template>
  </UModal>
</template>
