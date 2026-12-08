<script setup lang="ts">
import type { ChatModel } from '#shared/types/chat'

const props = withDefaults(defineProps<{ status?: 'ready' | 'submitted' | 'streaming'; disabled?: boolean; error?: string }>(), { status: 'ready' })
const emit = defineEmits<{ submit: []; stop: [] }>()
const text = defineModel<string>({ default: '' })
const model = defineModel<ChatModel | null>('model', { default: null })

const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('prompt')
const mirror = useTemplateRef<HTMLDivElement>('mirror')
const MIRROR_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'textIndent', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'boxSizing', 'wordBreak', 'overflowWrap'] as const

// Size the textarea from a hidden mirror so it never shrinks first (that reset scrollTop in Firefox).
function fit() {
  const el = prompt.value?.textareaRef
  const m = mirror.value
  if (!el || !m) return
  const cs = getComputedStyle(el)
  for (const k of MIRROR_PROPS) m.style[k] = cs[k]
  m.style.width = `${el.clientWidth}px`
  m.textContent = `${el.value}\n\u200b`
  const { height, pin } = fitComposer({
    contentH: m.scrollHeight + (el.offsetHeight - el.clientHeight),
    maxH: window.innerHeight / 2,
    selEnd: el.selectionEnd,
    len: el.value.length
  })
  el.style.height = `${height}px`
  if (pin) el.scrollTop = el.scrollHeight
}

watch(text, fit, { flush: 'post' })
let ro: ResizeObserver | undefined
onMounted(() => {
  fit()
  const el = prompt.value?.textareaRef
  if (el) (ro = new ResizeObserver(fit)).observe(el)
  window.addEventListener('resize', fit)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  window.removeEventListener('resize', fit)
})
</script>

<template>
  <div class="relative w-full">
    <div ref="mirror" aria-hidden="true" class="pointer-events-none invisible absolute left-0 top-0 -z-10 whitespace-pre-wrap" />
    <UChatPrompt
      ref="prompt"
      v-model="text"
      :autoresize="false"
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
