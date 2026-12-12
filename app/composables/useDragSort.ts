// Native HTML5 drag-and-drop reordering. Each list has its own `scope`; a drag only drops inside its own scope.
const from = ref<{ scope: string; key: string }>()
const over = ref<{ scope: string; key: string; after: boolean }>()

/** `keys` with `key` moved one step (-1 up, 1 down); undefined at the ends. */
export const shiftKey = (keys: string[], key: string, d: -1 | 1) => {
  const i = keys.indexOf(key)
  if (i < 0 || i + d < 0 || i + d >= keys.length) return undefined
  const out = [...keys]
  out.splice(i, 1)
  out.splice(i + d, 0, key)
  return out
}

export const useDragSort = () => {
  const clear = () => {
    from.value = undefined
    over.value = undefined
  }
  /** Spread on the row (`v-bind`); the row needs `relative` and a `<DropBar :at="bar(scope, key)" />` inside. */
  const attrs = (scope: string, key: string, keys: string[], onReorder: (keys: string[]) => void) => ({
    draggable: true,
    class: from.value?.scope === scope && from.value.key === key ? 'opacity-50' : undefined,
    onDragstart: (e: DragEvent) => {
      e.stopPropagation() // a chat row sits inside its project's row
      from.value = { scope, key }
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', key)
      }
    },
    onDragover: (e: DragEvent) => {
      if (from.value?.scope !== scope) return // foreign drag: let it bubble, never accept
      e.preventDefault()
      e.stopPropagation()
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
      over.value = { scope, key, after: e.clientY > r.top + r.height / 2 }
    },
    onDragleave: (e: DragEvent) => {
      if (
        over.value?.scope === scope &&
        over.value.key === key &&
        !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)
      )
        over.value = undefined
    },
    onDrop: (e: DragEvent) => {
      const f = from.value
      const o = over.value
      if (f?.scope !== scope) return
      e.preventDefault()
      e.stopPropagation()
      clear()
      const rest = keys.filter((k) => k !== f.key)
      const i = rest.indexOf(key)
      if (i < 0) return
      rest.splice(i + (o?.key === key && o.after ? 1 : 0), 0, f.key)
      if (rest.some((k, j) => k !== keys[j])) onReorder(rest)
    },
    onDragend: clear,
  })
  const bar = (scope: string, key: string) =>
    over.value?.scope === scope && over.value.key === key && from.value?.key !== key
      ? over.value.after
        ? ('after' as const)
        : ('before' as const)
      : undefined
  return { attrs, bar }
}
