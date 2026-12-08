<script setup lang="ts">
import type { ChatModel } from '#shared/types/chat'
import type { TokenMap } from '#shared/utils/attachments'

const props = withDefaults(defineProps<{ status?: 'ready' | 'submitted' | 'streaming'; disabled?: boolean; error?: string; history?: string[] }>(), { status: 'ready', history: () => [] })
const emit = defineEmits<{ submit: []; stop: [] }>()
const text = defineModel<string>({ default: '' })
const model = defineModel<ChatModel | null>('model', { default: null })

// `text` is the RAW model (full temp paths); `display` is what the textarea shows ([name.ext] tokens).
const map: TokenMap = new Map()
const display = ref(collapse(text.value, map))
let lastEmitted = text.value
let nav = -1 // ArrowUp/Down prompt history index, -1 = not browsing
watch(() => props.history, (h) => { if (nav >= 0) nav = h.indexOf(text.value) }) // keep place when the list refreshes
watch(display, (d) => { text.value = lastEmitted = expand(d, map) })
watch(text, (t) => {
  if (t === lastEmitted) return
  lastEmitted = t
  nav = -1
  if (!t) map.clear()
  display.value = collapse(t, map)
})

const uploading = ref<{ id: number; name: string }[]>([])
const dragging = ref(false)
const picker = useTemplateRef<HTMLInputElement>('picker')
const toast = useToast()
const taEl = () => prompt.value?.textareaRef
let nextId = 0

function setCursor(pos: number) {
  nextTick(() => { const el = taEl(); el?.focus(); el?.setSelectionRange(pos, pos) })
}

async function upload(files: File[]) {
  await Promise.all(files.map(async (f) => {
    const id = nextId++
    uploading.value.push({ id, name: f.name || 'image.png' })
    try {
      const { path } = await uploadFile(f)
      const el = taEl()
      const r = insertToken(display.value, el?.selectionStart ?? display.value.length, el?.selectionEnd ?? display.value.length, tokenFor(map, path))
      display.value = r.text
      setCursor(r.cursor)
    } catch (e) {
      toast.add({ title: `Couldn't attach ${f.name || 'file'}`, description: e instanceof Error ? e.message : undefined, color: 'error' })
    } finally {
      uploading.value = uploading.value.filter(u => u.id !== id)
    }
  }))
}

function onPaste(e: ClipboardEvent) {
  const files = [...e.clipboardData?.files ?? []]
  if (files.length) {
    e.preventDefault()
    return void upload(files)
  }
  const el = taEl()
  const t = e.clipboardData?.getData('text/plain') ?? ''
  const c = collapse(t, map)
  if (!el || c === t) return
  e.preventDefault()
  el.setRangeText(c, el.selectionStart, el.selectionEnd, 'end')
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function onDrop(e: DragEvent) {
  dragging.value = false
  upload([...e.dataTransfer?.files ?? []])
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  upload([...input.files ?? []])
  input.value = ''
}

function onKeydown(e: KeyboardEvent) {
  // Ctrl+C clears the input like pi's editor (Cmd+C still copies on the Mac).
  if (e.key === 'c' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault()
    const ta = taEl()
    if (!ta?.value) return
    ta.select()
    // execCommand keeps the clear on the native undo stack (Cmd+Z); fall back if unsupported.
    if (!document.execCommand('delete')) text.value = ''
    return
  }
  const el = taEl()
  if (el && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.isComposing && e.keyCode !== 229 && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && el.selectionStart === el.selectionEnd) {
    const dir = e.key === 'ArrowUp' ? -1 : 1
    const atEdge = dir < 0 ? el.selectionStart === 0 : nav >= 0 && el.selectionStart === el.value.length
    const r = atEdge ? navigateHistory(nav, props.history, dir, expand(display.value, map)) : null
    if (r) {
      e.preventDefault()
      nav = r.index
      display.value = collapse(r.text, map)
      setCursor(dir < 0 ? 0 : display.value.length)
      return
    }
  }
  if (!el || (e.key !== 'Backspace' && e.key !== 'Delete') || el.selectionStart !== el.selectionEnd) return
  const r = deleteTokenAt(display.value, el.selectionStart, e.key, map)
  if (!r) return
  e.preventDefault()
  display.value = r.text
  setCursor(r.cursor)
}

function onSubmit() {
  if (!uploading.value.length) emit('submit')
}

// per-path missing-file state (useFileState is a composable: run it in the setup context, once per path)
const nuxtApp = useNuxtApp()
const scope = effectScope()
type FileState = 'unknown' | 'ok' | 'missing'
const states = new Map<string, ComputedRef<FileState>>()
const tokens = computed(() => presentTokens(display.value, map))
watch(tokens, (ts) => {
  for (const t of ts) {
    const p = map.get(t)!
    if (!states.has(p)) states.set(p, nuxtApp.runWithContext(() => scope.run(() => useFileState(p))!) as ComputedRef<FileState>)
  }
}, { immediate: true })
const missing = (t: string) => states.get(map.get(t) ?? '')?.value === 'missing'
const tiles = computed(() => tokens.value.flatMap((token) => {
  const file = parseAttachmentPath(map.get(token)!)
  return file ? [{ token, file, missing: missing(token) }] : []
}))
const segments = computed(() => display.value.split(/(\[[^\][]*\])/).map(s => ({ s, mark: map.has(s), missing: missing(s) })))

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
  m.textContent = `${display.value}\u200b` // ZWSP keeps an empty value or a trailing newline one line tall
  const { height, pin } = fitComposer({
    contentH: m.scrollHeight + (el.offsetHeight - el.clientHeight),
    maxH: window.innerHeight / 2,
    selEnd: el.selectionEnd,
    len: el.value.length
  })
  el.style.height = `${height}px`
  if (pin) el.scrollTop = el.scrollHeight
}

// the highlight layer copies the textarea's box and follows its scroll
const layer = useTemplateRef<HTMLDivElement>('layer')
function syncLayer() {
  const el = taEl()
  const l = layer.value
  if (!el || !l) return
  const cs = getComputedStyle(el)
  for (const k of MIRROR_PROPS) l.style[k] = cs[k]
  l.style.width = `${el.clientWidth}px`
  l.scrollTop = el.scrollTop
}
watch(display, () => { fit(); nextTick(syncLayer) }, { flush: 'post' })
let ro: ResizeObserver | undefined
onMounted(() => {
  fit()
  syncLayer()
  const el = prompt.value?.textareaRef
  el?.addEventListener('scroll', syncLayer)
  if (el) (ro = new ResizeObserver(() => { fit(); syncLayer() })).observe(el)
  window.addEventListener('resize', fit)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  scope.stop()
  prompt.value?.textareaRef?.removeEventListener('scroll', syncLayer)
  window.removeEventListener('resize', fit)
})
</script>

<template>
  <div class="relative w-full" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
    <div ref="mirror" aria-hidden="true" class="pointer-events-none invisible absolute left-0 top-0 -z-10 whitespace-pre-wrap" />
    <UChatPrompt
      ref="prompt"
      v-model="display"
      :autoresize="false"
      class="[--ui-bg-field:var(--ui-bg-base)]"
      :class="dragging && 'bg-elevated'"
      :ui="{ footer: 'w-full flex items-center justify-end gap-1', base: 'relative z-[1] bg-transparent py-0 resize-none max-h-[50dvh] overflow-y-auto transition-[height] duration-150 ease-out motion-reduce:transition-none' }"
      placeholder="Message piano…"
      enterkeyhint="send"
      aria-label="Message"
      :disabled="disabled"
      @submit="onSubmit"
      @paste="onPaste"
      @keydown="onKeydown"
    >
      <template v-if="tiles.length || uploading.length" #header>
        <ul class="flex flex-wrap gap-3 pb-2">
          <li v-for="t in tiles" :key="t.token" class="relative flex w-16 flex-col gap-1">
            <div class="grid size-16 place-items-center overflow-hidden rounded-md bg-(--ui-bg-panel)" :class="t.missing && 'bg-error/20 text-error'">
              <UIcon v-if="t.missing" name="i-lucide-triangle-alert" class="size-6" />
              <img v-else-if="t.file.image" :src="uploadUrl(t.file.path)" :alt="t.file.name" class="size-full object-cover" @error="markMissing(t.file.path)">
              <UIcon v-else name="i-lucide-paperclip" class="size-6" />
            </div>
            <span class="truncate text-center text-xs" :class="t.missing ? 'text-error' : 'text-muted'" :title="t.file.name">{{ t.missing ? 'File missing' : t.file.name }}</span>
            <UButton icon="i-lucide-x" size="xs" color="neutral" variant="solid" class="absolute -right-1.5 -top-1.5 rounded-full" :aria-label="`Remove ${t.file.name}`" @click="display = removeToken(display, t.token)" />
          </li>
          <li v-for="u in uploading" :key="u.id" class="flex w-16 flex-col gap-1">
            <div class="grid size-16 place-items-center rounded-md bg-(--ui-bg-panel)"><UIcon name="i-lucide-loader-circle" class="size-5 animate-spin text-muted" /></div>
            <span class="truncate text-center text-xs text-muted" :title="u.name">{{ u.name }}</span>
          </li>
        </ul>
      </template>
      <div ref="layer" aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap text-transparent"><template v-for="(g, i) in segments" :key="i"><mark v-if="g.mark" class="rounded-sm text-transparent" :class="g.missing ? 'bg-error/20' : 'bg-primary/20'">{{ g.s }}</mark><template v-else>{{ g.s }}</template></template></div>
      <template #footer>
        <UButton icon="i-lucide-paperclip" color="neutral" variant="ghost" aria-label="Attach files" class="mr-auto" @click="picker?.click()" />
        <input ref="picker" type="file" multiple hidden @change="onPick">
        <ChatModelPicker v-model="model" />
        <UChatPromptSubmit :status="props.status" :disabled="(!display.trim() && props.status === 'ready') || uploading.length > 0" @stop="emit('stop')" />
      </template>
    </UChatPrompt>
    <p v-if="error" class="mt-2 text-sm text-error" role="alert">{{ error }}</p>
  </div>
</template>
