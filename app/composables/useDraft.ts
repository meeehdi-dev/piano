/** A text ref persisted per key in localStorage (client-only). No key = memory only. */
export const useDraft = (key: MaybeRefOrGetter<string | undefined>): Ref<string> => {
  const text = ref('')
  if (!import.meta.client) return text
  const writer = createDraftWriter()
  let last = ''
  watch(
    () => toValue(key),
    (k) => {
      writer.flush() // pending text still belongs to the previous key
      last = k ? readDraft(k) : ''
      text.value = last
    },
    { immediate: true, flush: 'sync' },
  )
  watch(
    text,
    (t) => {
      const k = toValue(key)
      if (k && t !== last) writer.set(k, t)
      last = t
    },
    { flush: 'sync' },
  )
  const flush = () => writer.flush()
  window.addEventListener('beforeunload', flush)
  window.addEventListener('pagehide', flush)
  if (getCurrentScope())
    onScopeDispose(() => {
      flush()
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
    })
  return text
}
