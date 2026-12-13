<script setup lang="ts">
const view = useFileView()
const open = computed({
  get: () => !!view.value,
  set: (v) => {
    if (!v) view.value = null
  },
})
const name = computed(() => view.value?.path.split('/').pop() ?? '')
const isMd = computed(() => /\.(md|markdown)$/i.test(name.value))
const raw = ref(false)
const media = computed(() => (view.value ? mediaOf(view.value.path) : null))
// Uploads live in the OS temp dir (outside home on macOS), which only the uploads endpoint serves.
const rawUrl = computed(
  () =>
    view.value &&
    (parseAttachmentPath(view.value.path) ? uploadUrl(view.value.path) : rawFileUrl(view.value.path, view.value.cwd)),
)

interface FileRes {
  path: string
  size: number
  text?: string
  binary?: boolean
  truncated?: boolean
}
const file = ref<FileRes>()
const error = ref('')
const loading = ref(false)
const html = ref('')
const body = useTemplateRef<HTMLElement>('body')
const MAX_HIGHLIGHT = 200_000

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function render(text: string, path: string) {
  if (text.length > MAX_HIGHLIGHT)
    return `<pre class="shiki">${text
      .split('\n')
      .map((l) => `<span class="line">${esc(l)}</span>`)
      .join('\n')}</pre>`
  const { codeToHtml, bundledLanguages, bundledLanguagesAlias } = await import('shiki')
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const lang = ext in bundledLanguages || ext in bundledLanguagesAlias ? ext : 'text'
  return (
    await codeToHtml(text, { lang, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false })
  ).replace(/^<pre[^>]*>/, '<pre class="shiki">')
}

function jump() {
  const line = view.value?.line
  if (!line || !body.value || (isMd.value && !raw.value)) return
  const lines = [...body.value.querySelectorAll('.line')].slice(line - 1, view.value?.lineEnd ?? line)
  for (const el of lines) el.classList.add('bg-elevated')
  lines[0]?.scrollIntoView({ block: lines.length > 1 ? 'start' : 'center' })
}

let seq = 0
watch(
  view,
  async (v) => {
    file.value = undefined
    error.value = ''
    html.value = ''
    raw.value = false
    if (!v || media.value) return
    const id = ++seq
    loading.value = true
    try {
      const r = await $fetch<FileRes>('/api/files', { query: { path: v.path, cwd: v.cwd } })
      if (id !== seq) return
      file.value = r
      if (r.text !== undefined && !isMd.value) html.value = await render(r.text, r.path)
    } catch (e) {
      if (id === seq)
        error.value =
          (e as { data?: { message?: string }; statusMessage?: string }).data?.message ??
          (e as { statusMessage?: string }).statusMessage ??
          'Could not load file'
    } finally {
      if (id === seq) loading.value = false
    }
    await nextTick()
    jump()
  },
  { immediate: true },
)

// Raw view of markdown highlights lazily, then jumps.
watch(raw, async (r) => {
  if (!r || html.value || file.value?.text === undefined) return
  html.value = await render(file.value.text, file.value.path)
  await nextTick()
  jump()
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="name"
    :ui="{
      overlay: 'z-60',
      content:
        'z-60 sm:max-w-5xl max-sm:inset-0 max-sm:size-full max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none',
      header: 'gap-3 pt-5 pb-4',
      wrapper: 'min-w-0 flex-1 pe-4',
      description: 'mt-1.5',
      close: 'static',
    }"
  >
    <template #description>
      <CopyPath :path="file?.path ?? view?.path ?? ''" dir />
    </template>
    <template #actions>
      <UButton
        v-if="media && rawUrl"
        :to="rawUrl"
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
      <div v-if="media && rawUrl" class="flex h-[70vh] items-center justify-center overflow-hidden rounded-md bg-black">
        <img v-if="media.kind === 'image'" :src="rawUrl" :alt="name" class="max-h-full max-w-full object-contain" />
        <video
          v-else-if="media.kind === 'video'"
          :src="rawUrl"
          controls
          autoplay
          playsinline
          class="max-h-full max-w-full"
        />
        <audio v-else-if="media.kind === 'audio'" :src="rawUrl" controls autoplay class="w-full max-w-lg" />
        <iframe v-else :src="rawUrl" :title="name" class="size-full bg-white" />
      </div>
      <p v-else-if="loading" class="text-sm text-muted">Loading…</p>
      <p v-else-if="error" class="text-sm text-error">{{ error }}</p>
      <p v-else-if="file?.binary" class="text-sm text-muted">Binary file, not shown</p>
      <template v-else-if="file?.text !== undefined">
        <div class="mb-2 flex items-center gap-2 text-xs text-muted">
          <UButton
            v-if="isMd"
            size="xs"
            color="neutral"
            variant="soft"
            :label="raw ? 'Rendered' : 'Raw'"
            @click="raw = !raw"
          />
          <span v-if="file.truncated">Truncated: showing the start of the file</span>
        </div>
        <div ref="body" class="max-h-[70vh] overflow-auto rounded-md bg-(--ui-bg-panel) p-3 text-xs">
          <ChatText v-if="isMd && !raw" :text="file.text" class="text-sm" />
          <div
            v-else
            class="file-code"
            :style="{ '--ln-w': `${String(file.text.split('\n').length).length}ch` }"
            v-html="html"
          />
        </div>
      </template>
    </template>
  </UModal>
</template>
