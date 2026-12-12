type Exists = 'ok' | 'missing'
export interface FileView {
  path: string
  line?: number
  lineEnd?: number
  cwd?: string
}

const key = (cwd: string | undefined, path: string) => `${cwd ?? ''}\0${path}`
const queue = new Map<string, Set<string>>() // cwd -> paths waiting for the next flush
let timer: ReturnType<typeof setTimeout> | undefined
const asked = new Set<string>() // asked this page load; a failed check is retried only after forgetMissing

/** Existence of paths found in text: queued, then one POST /api/files/check per cwd. Unknown (error/pending) = not linked. */
export function useFileExists(
  path: MaybeRefOrGetter<string>,
  cwd: MaybeRefOrGetter<string | undefined>,
): ComputedRef<boolean> {
  const states = useState<Record<string, Exists>>('file-exists', () => ({}))
  watchEffect(() => {
    const p = toValue(path)
    const c = toValue(cwd)
    const k = key(c, p)
    if (!import.meta.client || !p || states.value[k] || asked.has(k)) return
    asked.add(k)
    const set = queue.get(c ?? '') ?? new Set()
    set.add(p)
    queue.set(c ?? '', set)
    timer ??= setTimeout(() => flush(states), 100)
  })
  return computed(() => states.value[key(toValue(cwd), toValue(path))] === 'ok')
}

function flush(states: Ref<Record<string, Exists>>) {
  timer = undefined
  const batches = [...queue]
  queue.clear()
  for (const [c, set] of batches) {
    const all = [...set]
    for (let i = 0; i < all.length; i += 200) {
      const paths = all.slice(i, i + 200)
      $fetch<{ exists: boolean[] }>('/api/files/check', { method: 'POST', body: { ...(c ? { cwd: c } : {}), paths } })
        .then((r) => {
          paths.forEach((p, j) => {
            states.value[key(c || undefined, p)] = r.exists[j] ? 'ok' : 'missing'
          })
        })
        .catch(() => {
          /* stay unknown */
        })
    }
  }
}

/** Drop 'missing' entries (files may exist now), e.g. when a run ends. */
export function forgetMissing() {
  const states = useState<Record<string, Exists>>('file-exists', () => ({}))
  asked.clear()
  for (const k of Object.keys(states.value)) if (states.value[k] === 'missing') delete states.value[k]
}

export const useFileView = () => useState<FileView | null>('file-view', () => null)
export const openFile = (path: string, line?: number, cwd?: string, lineEnd?: number) => {
  useFileView().value = { path, line, lineEnd, cwd }
}
