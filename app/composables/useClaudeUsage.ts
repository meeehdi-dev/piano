import type { ClaudeLimits } from '#shared/types/usage'

let running = false

/** Claude plan limits (sidebar footer); undefined until the first answer. */
export const useClaudeUsage = () => {
  const usage = useState<ClaudeLimits | undefined>('claude-usage', () => undefined)
  const refresh = async () => {
    // An answer can take 15 s, and usePoll also calls on every tab switch.
    if (running) return
    running = true
    try {
      usage.value = await $fetch<ClaudeLimits>('/api/usage', { timeout: 30_000 })
    } catch {
      /* keep the last value */
    } finally {
      running = false
    }
  }
  return { usage, refresh }
}
