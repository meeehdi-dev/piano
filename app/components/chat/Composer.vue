<script setup lang="ts">
import type { ChatModel } from '#shared/types/chat'

const props = withDefaults(defineProps<{ status?: 'ready' | 'submitted' | 'streaming'; disabled?: boolean; error?: string }>(), { status: 'ready' })
const emit = defineEmits<{ submit: []; stop: [] }>()
const text = defineModel<string>({ default: '' })
const model = defineModel<ChatModel | null>('model', { default: null })

const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('prompt')
// Keep the caret line visible while typing at the end; mid-text edits must not jump.
watch(text, async () => {
  await nextTick()
  const el = prompt.value?.textareaRef
  if (el && el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight
}, { flush: 'post' })
</script>

<template>
  <div class="w-full">
    <UChatPrompt
      ref="prompt"
      v-model="text"
      class="[--ui-bg-field:var(--ui-bg-base)]"
      :ui="{ root: 'flex-row items-end', body: 'min-w-0 flex-1', footer: 'shrink-0', base: 'max-h-[50dvh] overflow-y-auto' }"
      placeholder="Message piano…"
      enterkeyhint="send"
      aria-label="Message"
      :disabled="disabled"
      @submit="emit('submit')"
    >
      <template #footer>
        <div class="flex min-w-0 items-center justify-end gap-1">
          <ChatModelPicker v-model="model" />
          <UChatPromptSubmit :status="props.status" :disabled="!text.trim() && props.status === 'ready'" @stop="emit('stop')" />
        </div>
      </template>
    </UChatPrompt>
    <p v-if="error" class="mt-2 text-sm text-error" role="alert">{{ error }}</p>
  </div>
</template>
