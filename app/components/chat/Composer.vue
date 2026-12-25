<script setup lang="ts">
import type { Editor } from '@tiptap/core'
import type { ChatModel } from '#shared/types/chat'
import type { MarkdownLike } from '~/utils/composer-editor'
import { mentionItems, mentionToken } from '~/utils/mentions'

const props = withDefaults(
  defineProps<{
    status?: 'ready' | 'submitted' | 'streaming'
    disabled?: boolean
    error?: string
    history?: string[]
    /** Agent or project the message goes to. */
    name?: string
    dequeue?: boolean
    /** Context usage, drawn as the composer's top edge. */
    context?: ReturnType<typeof contextLabel>
    /** The prompt cache has probably expired: fades the context bar. */
    cold?: boolean
  }>(),
  { status: 'ready', history: () => [] },
)
const emit = defineEmits<{ submit: []; stop: []; dequeue: []; command: [name: 'new'] }>()
// RAW markdown with full temp paths: what is submitted, drafted and recalled from history.
const text = defineModel<string>({ default: '' })
const model = defineModel<ChatModel | null>('model', { default: null })

// The editor is not bound with v-model: it writes `text` on update, and `text` is pushed back only for external changes.
const ed = useTemplateRef<{ editor?: Editor }>('ed')
const wrap = useTemplateRef<HTMLDivElement>('wrap')
const editor = () => ed.value?.editor
const md = () => (editor() as unknown as { markdown: MarkdownLike }).markdown
let lastEmitted = text.value
let nav = -1 // ArrowUp/Down prompt history index, -1 = not browsing
watch(
  () => props.history,
  (h) => {
    if (nav >= 0) nav = h.indexOf(text.value)
  },
) // keep place when the list refreshes

const paths = ref<string[]>([]) // attachment paths in the doc, in order, no repeats
function refresh() {
  const found = new Set<string>()
  editor()?.state.doc.descendants((n) => {
    if (n.type.name === 'attachment') found.add(n.attrs.path)
  })
  paths.value = [...found]
}

function load(t: string) {
  const e = editor()
  if (!e) return
  e.commands.setContent(toDoc(t, md()), { emitUpdate: false })
  refresh()
}

function onUpdate() {
  const e = editor()
  if (!e) return
  text.value = lastEmitted = editorMarkdown(e)
  refresh()
}

watch(text, (t) => {
  if (t === lastEmitted) return
  lastEmitted = t
  nav = -1
  load(t)
})

function onHistory(dir: 'up' | 'down') {
  const d = dir === 'up' ? -1 : 1
  const r = navigateHistory(nav, props.history, d, text.value)
  if (!r) return
  nav = r.index
  text.value = lastEmitted = r.text
  load(r.text)
  editor()?.commands.focus(d < 0 ? 'start' : 'end')
}

// Focus by piano itself, not by a user action in the editor: never on touch (no keyboard pop-up).
const focusEnd = () => void (isTouch() || editor()?.commands.focus('end'))
defineExpose({ focus: focusEnd })

// Slash commands piano handles itself; anything else (e.g. pi's own /commands) is sent as typed.
const commands = [
  { kind: 'command', name: 'new', label: '/new', description: 'Start a new chat', icon: 'i-lucide-square-pen' },
] as const
function runCommand(name: 'new') {
  text.value = ''
  emit('command', name)
}
const handlers = {
  mention: {
    canExecute: () => true,
    isActive: () => false,
    execute: (e: Editor, item: { name: string }) => ({
      run: () =>
        e
          .chain()
          .focus()
          .insertContent({ type: 'text', text: `${mentionToken(item.name)} ` })
          .run(),
    }),
  },
  command: {
    canExecute: () => true,
    isActive: () => false,
    execute: (_e: Editor, item: { name: 'new' }) => ({ run: () => runCommand(item.name) }),
  },
}
// Only a `/` at the very start of the message opens the menu.
const menuRoot = () => document.body // outside the scrolling wrapper, so the menu isn't clipped
// `@` mentions: sidebar agents, then projects (new_chat's targets); the sidebar keeps both lists fresh.
const { agents } = useAgents()
const { projects } = useProjects()
const mentions = computed(() => mentionItems(agents.value, projects.value))
const known = computed(() => new Set(mentions.value.map((i) => i.name.toLowerCase())))
const mentionSuggestion = {
  allow: ({ editor: e }: { editor: Editor }) => !e.isActive('code') && !e.isActive('codeBlock'),
}
watch(known, () => editor()?.commands.updateDecorations('mentionHighlight'))
const placeholder = () => (props.name ? `Message ${props.name}…` : 'Message piano…')
// Tiptap redraws the placeholder only on a transaction; an empty one adds no history or model update.
watch(
  () => props.name,
  () => editor()?.view.dispatch(editor()!.state.tr),
)
const suggestion = { allow: ({ range }: { range: { from: number } }) => range.from === 1 }

function onSubmit() {
  const cmd = commands.find((c) => text.value.trim() === c.label)
  if (cmd) return runCommand(cmd.name)
  if (!uploading.value.length) emit('submit')
}

const uploading = ref<{ id: number; name: string }[]>([])
const dragging = ref(false)
const picker = useTemplateRef<HTMLInputElement>('picker')
const toast = useToast()
let nextId = 0

// A chip goes in at the cursor with a space on each side unless whitespace is already there.
function insertAttachment(path: string) {
  const e = editor()
  if (!e) return
  const { $from, $to } = e.state.selection
  const chain = () => (isTouch() ? e.chain() : e.chain().focus()) // runs after the upload
  if (e.isActive('codeBlock')) return void chain().insertContent(path).run()
  const before =
    $from.parentOffset > 0 &&
    !/\s/.test($from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, undefined, '\0'))
  const after =
    $to.parentOffset >= $to.parent.content.size ||
    !/\s/.test($to.parent.textBetween($to.parentOffset, $to.parentOffset + 1, undefined, '\0'))
  chain()
    .insertContent([
      ...(before ? [{ type: 'text', text: ' ' }] : []),
      { type: 'attachment', attrs: { path } },
      ...(after ? [{ type: 'text', text: ' ' }] : []),
    ])
    .run()
}

// Tile ✕: drop the first chip with that path plus one adjacent space (after, else before).
function removeAttachment(path: string) {
  const e = editor()
  if (!e) return
  const { doc } = e.state
  let at = -1
  doc.descendants((n, pos) => {
    if (at < 0 && n.type.name === 'attachment' && n.attrs.path === path) at = pos
    return at < 0
  })
  if (at < 0) return
  let from = at
  let to = at + 1
  const char = (a: number, b: number) => doc.textBetween(a, b, '', '')
  if (to < doc.content.size && char(to, to + 1) === ' ') to++
  else if (from > 0 && char(from - 1, from) === ' ') from--
  e.commands.deleteRange({ from, to })
}

async function upload(files: File[]) {
  await Promise.all(
    files.map(async (f) => {
      const id = nextId++
      uploading.value.push({ id, name: f.name || 'image.png' })
      try {
        const { path } = await uploadFile(f)
        insertAttachment(path)
      } catch (e) {
        toast.add({
          title: `Couldn't attach ${f.name || 'file'}`,
          description: e instanceof Error ? e.message : undefined,
          color: 'error',
        })
      } finally {
        uploading.value = uploading.value.filter((u) => u.id !== id)
      }
    }),
  )
}

// Files upload; text/plain goes through pasteText (formatted when lossless, else literal); HTML-only pastes are dropped.
const editorProps = {
  attributes: { enterkeyhint: 'send', 'aria-label': 'Message', 'aria-multiline': 'true' },
  handlePaste(view: unknown, e: ClipboardEvent) {
    const files = [...(e.clipboardData?.files ?? [])]
    if (files.length) {
      e.preventDefault()
      void upload(files)
      return true
    }
    const e2 = editor()
    // A copied chat id (sidebar "Copy id") pastes as a chat badge.
    const id = e.clipboardData?.getData('text/plain').trim()
    if (e2 && id && !e2.isActive('codeBlock') && chatTitle(id) !== undefined) {
      e.preventDefault()
      return e2.commands.insertContent([
        { type: 'chatRef', attrs: { id } },
        { type: 'text', text: ' ' },
      ])
    }
    if (e2 && e.clipboardData?.getData('text/plain')) return pasteText(e2)(view, e)
    e.preventDefault()
    return true
  },
  handleDOMEvents: {
    keydown(view: unknown, e: KeyboardEvent) {
      // ProseMirror preventDefaults Esc (captureKeyDown), which would hide it from the page's Esc-to-stop.
      if (e.key === 'Escape') return true
      const e2 = editor()
      return !!e2 && shiftEnterKeydown(e2)(view, e)
    },
  },
  // Dropped files are uploaded by the wrapper's drop handler; keep ProseMirror from inserting them.
  handleDrop: (_view: unknown, e: DragEvent) => !!e.dataTransfer?.files.length,
}

function onDrop(e: DragEvent) {
  dragging.value = false
  upload([...(e.dataTransfer?.files ?? [])])
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  upload([...(input.files ?? [])])
  input.value = ''
}

// The context tooltip is anchored to the mouse; a new object per move makes it reposition.
const pointer = shallowRef<{ getBoundingClientRect: () => DOMRect }>()
function followPointer({ clientX, clientY }: PointerEvent) {
  pointer.value = { getBoundingClientRect: () => new DOMRect(clientX, clientY) }
}

// per-path missing-file state (useFileState is a composable: run it in the setup context, once per path)
const nuxtApp = useNuxtApp()
const scope = effectScope()
type FileState = 'unknown' | 'ok' | 'missing'
const states = shallowReactive(new Map<string, ComputedRef<FileState>>()) // reactive so chips update when a state arrives
watch(
  paths,
  (ps) => {
    for (const p of ps) {
      if (!states.has(p))
        states.set(p, nuxtApp.runWithContext(() => scope.run(() => useFileState(p))!) as ComputedRef<FileState>)
    }
  },
  { immediate: true },
)
const isMissing = (p: string) => states.get(p)?.value === 'missing'
const { chats } = useChats()
const chatTitle = (id: string) => {
  const c = chats.value.find((x) => x.id === id)
  return c && (c.title || 'New chat')
}
const extensions = composerExtensions({
  onSubmit,
  onHistory,
  isMissing,
  chatTitle,
  isMention: (n: string) => known.value.has(n.toLowerCase()),
  onDequeue: () => (props.dequeue ? (emit('dequeue'), true) : false),
})
const tiles = computed(() =>
  paths.value.flatMap((p) => {
    const file = parseAttachmentPath(p)
    return file ? [{ file, missing: isMissing(p) }] : []
  }),
)

// Grow with the content up to half the window; the wrapper's height transitions.
function fit() {
  const el = wrap.value
  const e = editor()
  const maxH = (window.visualViewport?.height ?? window.innerHeight) / 2
  if (!el || !e) return
  const { height, pin } = fitComposer({
    contentH: e.view.dom.offsetHeight,
    maxH,
    selEnd: e.state.selection.to,
    len: e.state.doc.content.size - 1,
  })
  el.style.height = `${height}px`
  el.style.maxHeight = `${maxH}px`
  if (pin) el.scrollTop = el.scrollHeight
}

watch(
  () => props.disabled,
  (d) => editor()?.setEditable(!d),
)
watch(
  () => ed.value?.editor,
  (e, _, onCleanup) => {
    if (!e) return
    if (text.value) load(text.value)
    else refresh()
    if (!props.disabled) focusEnd()
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(e.view.dom)
    onCleanup(() => ro.disconnect())
  },
  { immediate: true },
)
// chat→chat remounts the page (Nuxt keys pages by path) and the editor-created watcher focuses it; this covers `/`
// being reused when only the query changes (?agent / ?project / ?worktree). Hash-only changes (footnotes) are ignored.
const route = useRoute()
watch(
  () => route.fullPath.split('#')[0],
  () => !props.disabled && focusEnd(),
  { flush: 'post' },
)
onMounted(() => {
  window.addEventListener('resize', fit)
  window.visualViewport?.addEventListener('resize', fit)
})
onBeforeUnmount(() => {
  scope.stop()
  window.removeEventListener('resize', fit)
  window.visualViewport?.removeEventListener('resize', fit)
})
</script>

<template>
  <div
    class="relative flex w-full flex-col gap-2"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <UChatPrompt
      v-model="text"
      class="[--ui-bg-field:var(--ui-bg-base)]"
      :class="dragging && 'bg-elevated'"
      :ui="{ root: 'p-2', footer: 'w-full flex items-center justify-end gap-1' }"
      :disabled="disabled"
      @submit="onSubmit"
    >
      <template v-if="tiles.length || uploading.length" #header>
        <ul class="flex flex-wrap gap-2">
          <li v-for="t in tiles" :key="t.file.path" class="relative flex w-16 flex-col gap-1">
            <div
              class="grid size-16 place-items-center overflow-hidden rounded-md bg-(--ui-bg-panel)"
              :class="t.missing && 'bg-error/20 text-error'"
            >
              <UIcon v-if="t.missing" name="i-lucide-triangle-alert" class="size-6" />
              <img
                v-else-if="t.file.image"
                :src="uploadUrl(t.file.path)"
                :alt="t.file.name"
                class="size-full object-cover"
                @error="markMissing(t.file.path)"
              />
              <UIcon v-else name="i-lucide-paperclip" class="size-6" />
            </div>
            <span
              class="truncate text-center text-xs"
              :class="t.missing ? 'text-error' : 'text-muted'"
              :title="t.file.name"
              >{{ t.missing ? 'File missing' : t.file.name }}</span
            >
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="solid"
              class="absolute -right-1.5 -top-1.5 rounded-full pointer-coarse:p-1"
              :aria-label="`Remove ${t.file.name}`"
              @click="removeAttachment(t.file.path)"
            />
          </li>
          <li v-for="u in uploading" :key="u.id" class="flex w-16 flex-col gap-1">
            <div class="grid size-16 place-items-center rounded-md bg-(--ui-bg-panel)">
              <UIcon name="i-lucide-loader-circle" class="size-5 animate-spin text-muted" />
            </div>
            <span class="truncate text-center text-xs text-muted" :title="u.name">{{ u.name }}</span>
          </li>
        </ul>
      </template>
      <template #body>
        <div ref="wrap" class="overflow-y-auto transition-[height] duration-150 ease-out motion-reduce:transition-none">
          <UEditor
            ref="ed"
            content-type="markdown"
            :placeholder="{ placeholder, mode: 'firstLine' }"
            :editable="!disabled"
            :mention="false"
            :image="false"
            :starter-kit="composerProps.starterKit"
            :markdown="composerProps.markdown"
            :extensions="extensions"
            :editor-props="editorProps"
            :ui="{ base: 'p-0 sm:p-0' }"
            :handlers="handlers"
            @update:model-value="onUpdate"
          >
            <template #default="{ editor: e }">
              <UEditorSuggestionMenu
                :editor="e"
                :items="[...commands] as any"
                :suggestion="suggestion"
                :filter-fields="['name']"
                :append-to="menuRoot"
                :options="{ placement: 'top-start' }"
              />
              <UEditorSuggestionMenu
                :editor="e"
                char="@"
                plugin-key="mentionMenu"
                :items="mentions as any"
                :suggestion="mentionSuggestion"
                :filter-fields="['name']"
                :append-to="menuRoot"
                :options="{ placement: 'top-start' }"
              />
            </template>
          </UEditor>
        </div>
      </template>
      <template #footer>
        <UButton
          icon="i-lucide-paperclip"
          color="neutral"
          variant="ghost"
          aria-label="Attach files"
          class="mr-auto"
          @click="picker?.click()"
        />
        <input ref="picker" type="file" multiple hidden @change="onPick" />
        <ChatModelPicker v-model="model" />
        <UChatPromptSubmit
          :status="props.status"
          streaming-color="error"
          streaming-variant="soft"
          submitted-color="error"
          submitted-variant="soft"
          :disabled="(!text.trim() && props.status === 'ready') || uploading.length > 0"
          @mousedown.prevent
          @stop="emit('stop')"
        />
      </template>
    </UChatPrompt>
    <!-- Clipped to the prompt's rounded shape so the bar follows its top edge. -->
    <div
      v-if="props.context?.pct !== undefined"
      class="pointer-events-none absolute inset-x-0 top-0 z-10 h-4 overflow-hidden rounded-t-lg"
      role="progressbar"
      :aria-valuenow="Math.round(props.context.pct)"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`Context usage ${props.context.text}`"
    >
      <div
        class="h-0.5 transition-[width,opacity] duration-500 motion-reduce:transition-none"
        :class="[
          props.context.color === 'error'
            ? 'bg-error'
            : props.context.color === 'warning'
              ? 'bg-warning'
              : 'bg-primary',
          props.cold && 'opacity-40',
        ]"
        :style="{ width: `${props.context.pct}%` }"
      />
    </div>
    <!-- Hover strip: 6px above the composer and 2px over the bar, clear of the New chat button and the tiles' ✕. -->
    <UTooltip
      v-if="props.context?.pct !== undefined"
      :reference="pointer"
      :delay-duration="200"
      disable-hoverable-content
      :content="{
        side: 'right',
        sideOffset: 12,
        ariaLabel: `Current context ${props.context.used}, max context ${props.context.max}`,
      }"
      :ui="{ content: 'context-tip pointer-events-none h-auto flex-col items-stretch p-2' }"
    >
      <div class="absolute inset-x-0 -top-1.5 h-2" aria-hidden="true" @pointermove="followPointer" />
      <template #content>
        <p class="flex items-center gap-2">
          <UIcon name="i-lucide-gauge" class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span class="text-muted">Current context</span>
          <span class="ml-auto tabular-nums">{{ props.context.used }}</span>
        </p>
        <p class="flex items-center gap-2">
          <UIcon name="i-lucide-ruler" class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span class="text-muted">Max context</span>
          <span class="ml-auto tabular-nums">{{ props.context.max }}</span>
        </p>
      </template>
    </UTooltip>
    <p v-if="error" class="text-sm text-error" role="alert">{{ error }}</p>
  </div>
</template>

<style>
/* Reka's positioned wrapper would still catch a fast pointer: that closes the tooltip (flicker) and blocks clicks. */
[data-reka-popper-content-wrapper]:has(> .context-tip) {
  pointer-events: none;
}
</style>
