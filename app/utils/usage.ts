/** Same output as pi's footer formatTokens. */
export const formatTokens = (n: number): string => {
  if (n < 1000) return n.toString()
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`
  if (n < 1000000) return `${Math.round(n / 1000)}k`
  if (n < 10000000) return `${(n / 1000000).toFixed(1)}M`
  return `${Math.round(n / 1000000)}M`
}

/** Context usage text like pi's footer: `12.3%/200k (auto)`. `pct`, `used` and `max` only when both values are known. */
export const contextLabel = (
  tokens: number | null,
  window: number | undefined,
  auto: boolean,
): { text: string; color?: 'warning' | 'error'; pct?: number; used?: string; max?: string } => {
  const a = auto ? ' (auto)' : ''
  if (window && window > 0) {
    if (tokens === null) return { text: `?/${formatTokens(window)}${a}` }
    const pct = (tokens / window) * 100
    return {
      text: `${pct.toFixed(1)}%/${formatTokens(window)}${a}`,
      color: pct > 90 ? 'error' : pct > 70 ? 'warning' : undefined,
      pct: Math.min(100, Math.max(0, pct)),
      used: formatTokens(tokens),
      max: formatTokens(window),
    }
  }
  return { text: `${tokens === null ? '?' : formatTokens(tokens)}${a}` }
}

/** `84k tokens in context (42%)`; `pct` comes from `contextLabel`. Undefined when there is nothing to show. */
export const contextHint = (tokens: number | null | undefined, pct: number | undefined): string | undefined =>
  tokens ? `${formatTokens(tokens)} tokens in context${pct === undefined ? '' : ` (${Math.round(pct)}%)`}` : undefined
