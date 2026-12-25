export interface LimitWindow {
  /** Used share of the limit, 0-100. */
  pct: number
  /** Next reset (epoch ms). */
  resetsAt: number | null
}
/** GET /api/usage: the Claude plan limits. */
export interface ClaudeLimits {
  /** `stale`: the last request failed, the windows are the last good ones. `none`: no plan limits (no login, or an API key). `error`: failed, and nothing good to show. */
  state: 'ok' | 'stale' | 'none' | 'error'
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
}
