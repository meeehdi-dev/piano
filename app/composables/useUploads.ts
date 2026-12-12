export const uploadUrl = (path: string) => `/api/uploads?path=${encodeURIComponent(path)}`

export const uploadFile = (file: File) =>
  $fetch<{ path: string; name: string }>('/api/uploads', {
    method: 'POST',
    query: { name: file.name || 'image.png' },
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })

type FileState = 'unknown' | 'ok' | 'missing'

/** Shared per-path cache; one `?check=1` request per path per page load. */
export function useFileState(path: MaybeRefOrGetter<string>): ComputedRef<FileState> {
  const states = useState<Record<string, FileState>>('upload-states', () => ({}))
  const p = computed(() => toValue(path))
  watchEffect(() => {
    const k = p.value
    if (!import.meta.client || !k || states.value[k]) return
    states.value[k] = 'unknown'
    $fetch<{ exists: boolean }>('/api/uploads', { query: { path: k, check: 1 } })
      .then((r) => {
        if (states.value[k] !== 'missing') states.value[k] = r.exists ? 'ok' : 'missing'
      })
      .catch(() => {
        /* stay unknown */
      })
  })
  return computed(() => states.value[p.value] ?? 'unknown')
}

export function markMissing(path: string) {
  useState<Record<string, FileState>>('upload-states', () => ({})).value[path] = 'missing'
}
