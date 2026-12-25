<script setup lang="ts">
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import type { TerminalEvent } from '#shared/types/chat'

// Mounted only while visible: showing it again rejoins the shell, which sends `replay` and redraws.
const props = defineProps<{ chat: string }>()
const emit = defineEmits<{ running: []; exit: [error?: string] }>()
const host = useTemplateRef<HTMLElement>('host')
const lost = ref(false)
const toast = useToast()
let dispose = () => {}
let disposed = false
onBeforeUnmount(() => {
  disposed = true
  dispose()
})

/** xterm takes plain colors only: resolve the theme's CSS value through the browser. */
const colorReader = (probe: HTMLElement) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  return (css: string) => {
    probe.style.color = css
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = getComputedStyle(probe).color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return `rgba(${r}, ${g}, ${b}, ${a! / 255})`
  }
}

onMounted(async () => {
  const el = host.value!
  const fontFamily = getComputedStyle(el).fontFamily
  // Cells are measured once, at open: the font must be there.
  await document.fonts.load(`13px ${fontFamily}`).catch(() => {})
  if (disposed) return
  const term = new Terminal({ fontFamily, fontSize: 13, cursorBlink: true })
  const fit = new FitAddon()
  term.loadAddon(fit)

  const color = colorReader(el)
  const paint = () => {
    const background = color('var(--ui-bg-panel)')
    term.options.theme = {
      background,
      foreground: color('var(--ui-text)'),
      cursor: color('var(--ui-text-highlighted)'),
      cursorAccent: background,
      selectionBackground: color('color-mix(in oklab, var(--ui-primary) 30%, transparent)'),
    }
    // The default ANSI colors are made for a dark background.
    term.options.minimumContrastRatio = document.documentElement.classList.contains('dark') ? 1 : 4.5
  }
  paint()
  const themes = new MutationObserver(paint)
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

  term.open(el)
  fit.fit()
  if (!isTouch()) term.focus() // a tap still focuses it

  const url = `/api/chats/${props.chat}/terminal`
  let connected = false
  let replayed = false
  let replaying = 0
  const input = terminalInput(
    (body) => $fetch(url, { method: 'POST', body }),
    () => ({ cols: term.cols, rows: term.rows }),
    (e) => {
      // 409 = the shell is gone: the stream says so with `exit`.
      if ((e as { statusCode?: number }).statusCode !== 409)
        toast.add({ title: apiError(e, 'Could not send the input to the terminal.').message, color: 'error' })
    },
  )
  // While `replay` is parsed, xterm answers old queries again: those would arrive as typed text.
  term.onData((data) => {
    if (connected && !replaying) input.send(data)
  })
  term.onResize(() => {
    if (connected) input.resize()
  })
  term.textarea?.addEventListener('focus', () => {
    if (connected) input.resize()
  })

  let es: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  const on = <T extends TerminalEvent['type']>(type: T, run: (e: Extract<TerminalEvent, { type: T }>) => void) =>
    es!.addEventListener(type, (e) => run(JSON.parse((e as MessageEvent<string>).data)))
  const close = () => {
    connected = false
    clearTimeout(timer)
    es?.close()
    es = undefined
  }
  /** `start`: only the first connection may start a shell. */
  const open = (start: boolean) => {
    const sent = { cols: term.cols, rows: term.rows }
    const source = (es = new EventSource(`${url}?cols=${sent.cols}&rows=${sent.rows}${start ? '&start=1' : ''}`))
    on('replay', (e) => {
      attempt = 0
      lost.value = false
      connected = replayed = true
      replaying++
      // Reset in the write queue: a reconnect replaces what is on screen.
      term.write(`\x1bc${e.data}`, () => replaying--)
      if (term.cols !== sent.cols || term.rows !== sent.rows) input.resize()
      emit('running')
    })
    on('data', (e) => term.write(e.data))
    on('exit', (e) => {
      close()
      input.close()
      // A retry may not start a shell: a plain `exit` then means the first request never did.
      emit('exit', e.error ?? (!start && !replayed ? 'The terminal could not start. Try again.' : undefined))
    })
    // Native retry would reuse the URL, `start=1` included.
    source.addEventListener('error', () => {
      if (es !== source) return
      close()
      lost.value = true
      timer = setTimeout(() => open(false), Math.min(1000 * 2 ** attempt++, 10000))
    })
  }
  open(true)

  const sizes = new ResizeObserver(() => {
    if (el.clientWidth && el.clientHeight) fit.fit()
  })
  sizes.observe(el)

  dispose = () => {
    close()
    sizes.disconnect()
    themes.disconnect()
    term.dispose()
  }
})
</script>

<template>
  <div class="relative flex size-full flex-col bg-(--ui-bg-panel) p-2">
    <div ref="host" class="min-h-0 flex-1 overflow-hidden font-mono" />
    <p v-if="lost" class="absolute top-2 right-4 text-xs text-muted" role="status">Reconnecting…</p>
  </div>
</template>

<style src="@xterm/xterm/css/xterm.css" />
