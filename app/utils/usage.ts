/** Same output as pi's footer formatTokens. */
export const formatTokens = (n: number): string => {
  if (n < 1000) return n.toString()
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`
  if (n < 1000000) return `${Math.round(n / 1000)}k`
  if (n < 10000000) return `${(n / 1000000).toFixed(1)}M`
  return `${Math.round(n / 1000000)}M`
}

/** Context usage text like pi's footer: `12.3%/200k (auto)`. */
export const contextLabel = (
  tokens: number | null,
  window: number | undefined,
  auto: boolean,
): { text: string; color?: 'warning' | 'error'; pct?: number } => {
  const a = auto ? ' (auto)' : ''
  if (window && window > 0) {
    if (tokens === null) return { text: `?/${formatTokens(window)}${a}` }
    const pct = (tokens / window) * 100
    return {
      text: `${pct.toFixed(1)}%/${formatTokens(window)}${a}`,
      color: pct > 90 ? 'error' : pct > 70 ? 'warning' : undefined,
      pct: Math.min(100, Math.max(0, pct)),
    }
  }
  return { text: `${tokens === null ? '?' : formatTokens(tokens)}${a}` }
}

/** Remaining % of a 5h/7d usage window. */
export const remaining = (usedPct: number): number => Math.min(100, Math.max(0, 100 - usedPct))

/** Inverse of the used thresholds (>90 / >70 used). */
export const remainingColor = (r: number): 'error' | 'warning' | 'primary' =>
  r < 10 ? 'error' : r < 30 ? 'warning' : 'primary'

/** Short time until a reset (ms timestamps): `3d 4h`, `2h 14m`, `12m`, `<1m`. */
export const timeLeft = (resetsAt: number, now: number): string => {
  const m = Math.floor((resetsAt - now) / 60_000)
  if (m < 1) return '<1m'
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${m}m`
}
