/** Lazy GET with loading/failed state; a newer load supersedes an older one. */
export function lazyFetch<T>(
  url: string,
  query: () => Record<string, string | undefined>,
  want: () => boolean = () => true,
) {
  const data = shallowRef<T>()
  const loading = ref(false)
  const failed = ref(false)
  let seq = 0
  async function load() {
    if (!want()) return
    const mine = ++seq
    loading.value = true
    failed.value = false
    try {
      const r = await $fetch<T>(url, { query: query() })
      if (mine === seq) data.value = r
    } catch {
      if (mine === seq) {
        failed.value = true
        data.value = undefined
      }
    } finally {
      if (mine === seq) loading.value = false
    }
  }
  return { data, loading, failed, load }
}
