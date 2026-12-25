export interface TrustPrompt {
  cwd: string
  options: Array<{ choice: string; label: string }>
}

let resolver: ((choice: string | null) => void) | undefined

/** Project trust: pi can't ask over RPC, so piano asks, saves the choice, then retries. */
export const useTrust = () => {
  const open = useState<TrustPrompt | undefined>('trust-prompt')
  const answer = (choice: string | null) => {
    const r = resolver
    resolver = undefined
    open.value = undefined
    r?.(choice)
  }
  /** Runs `fn`; on 409 trust_required asks, saves the decision and retries. Rejects with `{ cancelled }` if dismissed. */
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let i = 0; ; i++) {
      try {
        return await fn()
      } catch (e) {
        const d = (e as { data?: { data?: { code?: string; cwd?: string } } })?.data?.data
        if (d?.code !== 'trust_required' || !d.cwd || i >= 2) throw e
        const t = await $fetch<TrustPrompt & { required: boolean }>('/api/trust', { query: { cwd: d.cwd } })
        if (t.required) {
          resolver?.(null)
          const choice = await new Promise<string | null>((ok) => {
            resolver = ok
            // The dialog stores the focused element and refocuses it on close: the keyboard would pop up.
            if (isTouch()) (document.activeElement as HTMLElement | null)?.blur()
            open.value = t
          })
          if (!choice) throw Object.assign(new Error('Cancelled'), { cancelled: true })
          await $fetch('/api/trust', { method: 'POST', body: { cwd: t.cwd, choice } })
        }
      }
    }
  }
  return { open, answer, guard }
}
