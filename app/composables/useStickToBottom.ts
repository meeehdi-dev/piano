import type { Ref } from 'vue'

export const scrollParent = (el: HTMLElement | null) => {
  for (let n = el?.parentElement; n; n = n.parentElement)
    if (/(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n
}

// Keeps the scroller pinned to the bottom of `content` until the user scrolls away.
export const useStickToBottom = (content: Ref<HTMLElement | null>, resetKey: Ref<unknown>) => {
  const stuck = ref(true)
  const below = ref(false)
  const above = ref(false)
  let sc: HTMLElement | undefined
  let lastIntent = 0
  const intent = () => {
    lastIntent = Date.now()
  }
  const measure = () => {
    if (sc) {
      below.value = sc.scrollHeight - sc.scrollTop - sc.clientHeight > NEAR
      above.value = sc.scrollTop > NEAR
    }
  }
  const smoothly = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
  const toBottom = (smooth = false) => {
    if (!sc) return
    sc.scrollTo({ top: sc.scrollHeight, behavior: smooth ? smoothly() : 'instant' })
    measure()
  }
  // Set while a just-sent message is kept in view (see anchoredTarget); cleared by user intent, overflow or chat change.
  let anchorEl: HTMLElement | null = null
  const settle = () => {
    if (!sc || !anchorEl) return
    if (!anchorEl.isConnected) {
      anchorEl = null
      stuck.value = true
      toBottom()
      return
    }
    const top = Math.max(anchorEl.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 8, 0)
    const t = anchoredTarget(top, sc.scrollTop, sc.scrollHeight, sc.clientHeight)
    if (t.mode === 'stuck') {
      anchorEl = null
      stuck.value = true
      toBottom()
    } else sc.scrollTop = t.top
  }

  // Held: an element the user just toggled keeps its on-screen position while the content around it animates.
  // When the content gets shorter than the view allows, the browser clamps the scroll, so it ends at the bottom.
  let held: { el: HTMLElement; offset: number; until: number } | null = null
  const keepHeld = () => {
    if (!sc || !held) return false
    if (Date.now() > held.until || !held.el.isConnected) {
      held = null
      return false
    }
    sc.scrollTop += held.el.getBoundingClientRect().top - sc.getBoundingClientRect().top - held.offset
    return true
  }
  const hold = (el: HTMLElement, ms = 400) => {
    if (!sc) return
    anchorEl = null
    stuck.value = false
    held = { el, offset: el.getBoundingClientRect().top - sc.getBoundingClientRect().top, until: Date.now() + ms }
  }

  const onScroll = () => {
    measure()
    if (held && Date.now() <= held.until) return
    if (anchorEl) {
      if (Date.now() - lastIntent >= 500) return
      anchorEl = null
    }
    if (sc)
      stuck.value = nextStuck(
        stuck.value,
        sc.scrollHeight - sc.scrollTop - sc.clientHeight,
        Date.now() - lastIntent < 500,
      )
  }
  const onWheel = (e: WheelEvent) => {
    if (e.deltaY < 0) intent()
  }
  const onPointer = (e: PointerEvent) => {
    if (e.target === sc) intent()
  }
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
    if (['ArrowUp', 'PageUp', 'Home'].includes(e.key) || (e.key === ' ' && e.shiftKey)) intent()
  }

  watch(
    content,
    (el, _, onCleanup) => {
      sc = scrollParent(el)
      if (!el || !sc) return
      const s = sc
      let prevH = s.clientHeight
      const ro = new ResizeObserver(() => {
        const h = s.clientHeight
        if (keepHeld()) {
          /* toggled element stays put */
        } else if (anchorEl) settle()
        else if (stuck.value) toBottom()
        else if (h !== prevH) s.scrollTop = keepBottom(prevH, h, s.scrollTop) // no user intent, so the scroll handler can't unstick
        prevH = h
        measure()
      })
      ro.observe(el)
      ro.observe(s)
      s.addEventListener('scroll', onScroll, { passive: true })
      s.addEventListener('wheel', onWheel, { passive: true })
      s.addEventListener('touchmove', intent, { passive: true })
      s.addEventListener('pointerdown', onPointer)
      window.addEventListener('keydown', onKey)
      if (stuck.value) toBottom()
      onCleanup(() => {
        ro.disconnect()
        s.removeEventListener('scroll', onScroll)
        s.removeEventListener('wheel', onWheel)
        s.removeEventListener('touchmove', intent)
        s.removeEventListener('pointerdown', onPointer)
        window.removeEventListener('keydown', onKey)
      })
    },
    { flush: 'post' },
  )

  watch(resetKey, () => {
    held = null
    anchorEl = null
    stuck.value = true
    toBottom()
  })

  // smooth: animated scroll for explicit jumps; stays stuck while it runs (no user intent), and new content snaps to the bottom.
  const stick = (smooth = false) => {
    held = null
    anchorEl = null
    stuck.value = true
    toBottom(smooth)
  }
  const anchor = (el: HTMLElement | null) => {
    if (!el) return stick()
    anchorEl = el
    stuck.value = false
    settle()
  }
  // Jump up to the last [data-role=user] element above the view (or the very top); unsticks so streaming doesn't pull back down.
  const toPrevious = () => {
    if (!sc) return
    const scTop = sc.getBoundingClientRect().top
    const prev = Array.from(content.value?.querySelectorAll<HTMLElement>('[data-role=user]') ?? []).findLast(
      (el) => el.getBoundingClientRect().top < scTop - 1,
    )
    held = null
    anchorEl = null
    stuck.value = false
    intent() // the smooth scroll starts near the bottom; without intent, onScroll would re-stick and hide "Jump to latest"
    sc.scrollTo({
      top: prev ? Math.max(prev.getBoundingClientRect().top - scTop + sc.scrollTop - 16, 0) : 0,
      behavior: smoothly(),
    })
  }
  return { stuck, below, above, stick, anchor, hold, toPrevious }
}
