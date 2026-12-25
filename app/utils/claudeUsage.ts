import type { LimitWindow } from '#shared/types/usage'

const timeLeft = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  const h = Math.floor(m / 60)
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  if (h) return `${h}h ${m % 60}m`
  return m ? `${m}m` : '<1m'
}

/** One Claude limit as shown in the sidebar footer. `pct` is undefined when unknown, also after a reset: the old value is wrong then. */
export const usageRow = (w: LimitWindow | null | undefined, now: number) => {
  if (!w) return { pct: undefined, bar: '', time: '', text: 'unknown' }
  if (w.resetsAt !== null && w.resetsAt <= now) return { pct: undefined, bar: '', time: 'reset', text: 'reset' }
  const pct = Math.round(w.pct)
  const time = w.resetsAt === null ? '' : timeLeft(w.resetsAt - now)
  return {
    pct,
    bar: pct >= 90 ? 'bg-error' : pct >= 75 ? 'bg-warning' : 'bg-primary',
    time,
    text: `${pct}% used${time && `, resets in ${time}`}`,
  }
}
