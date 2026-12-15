const BTN = 24 // quote button size (xs), px
const GAP = 6

/** Tracks a finished text selection inside one message of `content`; `quote` holds the text and where to float the button. */
export function useQuoteSelection(content: Ref<HTMLElement | null>) {
  const quote = ref<{ text: string; top: number; left: number } | null>(null)
  let selecting = false
  const clear = () => {
    quote.value = null
  }
  const update = () => {
    const sel = window.getSelection()
    const text = sel?.toString() ?? ''
    if (selecting || !sel || sel.rangeCount === 0 || sel.isCollapsed || !text.trim() || !sel.focusNode) return clear()
    const range = sel.getRangeAt(0)
    const node = range.commonAncestorContainer
    const el = node instanceof Element ? node : node.parentElement
    const msg = el?.closest('article[data-role]')
    if (!msg || !content.value?.contains(msg)) return clear()
    // Float at the end the pointer finished on: above the start for a backward drag, below the end otherwise.
    const caret = document.createRange()
    caret.setStart(sel.focusNode, sel.focusOffset)
    const rect = caret.getClientRects()[0] ?? caret.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight) return clear()
    const forward = range.startContainer === sel.anchorNode && range.startOffset === sel.anchorOffset
    const top = forward ? rect.bottom + GAP : rect.top - BTN - GAP
    quote.value = {
      text,
      top: Math.max(0, Math.min(top, window.innerHeight - BTN)),
      left: Math.max(0, Math.min(rect.left - BTN / 2, window.innerWidth - BTN)),
    }
  }
  const down = (e: PointerEvent) => {
    if (e.defaultPrevented) return // the quote button itself
    selecting = true
    clear()
  }
  const up = () => {
    if (!selecting) return
    selecting = false
    update()
  }
  onMounted(() => {
    document.addEventListener('selectionchange', update)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    window.addEventListener('scroll', update, { capture: true, passive: true })
    window.addEventListener('resize', update)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('selectionchange', update)
    document.removeEventListener('pointerdown', down)
    document.removeEventListener('pointerup', up)
    document.removeEventListener('pointercancel', up)
    window.removeEventListener('scroll', update, { capture: true })
    window.removeEventListener('resize', update)
  })
  return { quote, clear }
}
