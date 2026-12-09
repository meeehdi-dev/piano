export function useToolsSidebar() {
  const track = useTrack()
  const open = ref(false)
  // Global UI setting, not per chat (width is persisted separately by Nuxt UI).
  const collapsed = useCookie<boolean>('piano-tools-collapsed', { default: () => false, maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
  const mq = matchMedia('(min-width: 1024px)') // Tailwind lg; desktop collapses, mobile uses the slide-over
  const lg = ref(mq.matches)
  const onMq = () => { lg.value = mq.matches }
  mq.addEventListener('change', onMq)
  onScopeDispose(() => mq.removeEventListener('change', onMq))
  const expanded = computed(() => lg.value ? !collapsed.value : open.value)
  const toggle = () => { track('tools-sidebar.toggle'); if (lg.value) collapsed.value = !collapsed.value; else open.value = !open.value }
  return { collapsed, lg, open, expanded, toggle }
}
