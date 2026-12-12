export function useTreeCollapse() {
  const track = useTrack()
  // shortcut: keys of deleted agents/projects/repos linger in the cookie, prune if it ever nears 4 KB.
  const collapsed = useCookie<string[]>('piano-tree-collapsed', {
    default: () => [],
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  })
  const isCollapsed = (k: string) => collapsed.value.includes(k)
  /** Flip a branch; `focusId` (the control that replaces the clicked one) gets focus once rendered. */
  const toggle = (k: string, focusId?: string) => {
    collapsed.value = toggleKey(collapsed.value, k)
    if (collapsed.value.includes(k)) track('tree.collapse')
    if (focusId) void nextTick(() => document.getElementById(focusId)?.focus())
  }
  const expand = (keys: string[]) => {
    const next = collapsed.value.filter((k) => !keys.includes(k))
    if (next.length !== collapsed.value.length) collapsed.value = next
  }
  return { isCollapsed, toggle, expand }
}
