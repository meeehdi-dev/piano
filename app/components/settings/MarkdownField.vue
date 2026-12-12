<script setup lang="ts">
const text = defineModel<string>({ required: true })
const { label, rows = 10 } = defineProps<{ label: string; description?: string; rows?: number }>()
// Rendered by default; an empty field opens straight in edit mode.
const preview = ref(!!text.value.trim())
</script>

<template>
  <UFormField :label="label" :description="description">
    <template #hint>
      <UButton
        :label="preview ? 'Edit' : 'Preview'"
        :icon="preview ? 'i-lucide-pencil' : 'i-lucide-eye'"
        color="neutral"
        variant="soft"
        size="xs"
        @click="preview = !preview"
      />
    </template>
    <div v-if="preview" class="min-h-24 rounded-md bg-(--ui-bg-field) px-3 py-2 text-sm" @dblclick="preview = false">
      <ChatText v-if="text.trim()" :text="text" />
      <p v-else class="text-muted">Empty. Double-click or press Edit to write.</p>
    </div>
    <UTextarea
      v-else
      v-model="text"
      :rows="rows"
      autoresize
      :maxrows="40"
      :aria-label="label"
      class="w-full font-mono"
    />
  </UFormField>
</template>
