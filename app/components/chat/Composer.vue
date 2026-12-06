<script setup lang="ts">
import type { ChatModel } from '#shared/types/chat'

const props = withDefaults(defineProps<{ status?: 'ready' | 'submitted' | 'streaming'; disabled?: boolean; error?: string }>(), { status: 'ready' })
const emit = defineEmits<{ submit: []; stop: [] }>()
const text = defineModel<string>({ default: '' })
const model = defineModel<ChatModel | null>('model', { default: null })

const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('prompt')
// One row (textarea + picker + send) until the text has a newline or wraps; then actions drop to their own row. Sticky until the text is empty.
const expanded = ref(false)
watch(text, async (t) => {
  if (!t) { expanded.value = false; return }
  if (expanded.value) return
  await nextTick()
  const el = prompt.value?.textareaRef
  if (!el) return
  const cs = getComputedStyle(el)
  const lh = Number.parseFloat(cs.lineHeight) || 20
  const pad = Number.parseFloat(cs.paddingTop) + Number.parseFloat(cs.paddingBottom)
  if (t.includes('\n') || el.scrollHeight - pad > lh * 1.5) {
    expanded.value = true
    await nextTick()
    // UTextarea listens to `input` to recompute its rows; this also re-emits modelValue (same value, harmless).
    el.dispatchEvent(new Event('input')) // UTextarea recomputes its rows for the new width
  }
})
</script>

<template>
  <div class="w-full">
    <UChatPrompt
      ref="prompt"
      v-model="text"
      class="[--ui-bg-field:var(--ui-bg-base)]"
      :ui="expanded ? { body: 'w-full' } : { root: 'flex-row items-end', body: 'min-w-0 flex-1', footer: 'shrink-0' }"
      placeholder="Message piano…"
      enterkeyhint="send"
      aria-label="Message"
      :maxrows="8"
      :disabled="disabled"
      @submit="emit('submit')"
    >
      <template #footer>
        <div class="flex min-w-0 items-center justify-end gap-1" :class="expanded && 'ms-auto'">
          <ChatModelPicker v-model="model" />
          <UChatPromptSubmit :status="props.status" :disabled="!text.trim() && props.status === 'ready'" @stop="emit('stop')" />
        </div>
      </template>
    </UChatPrompt>
    <p v-if="error" class="mt-2 text-sm text-error" role="alert">{{ error }}</p>
  </div>
</template>
