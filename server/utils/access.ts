export interface AccessInput {
  /** Socket peer address (not a header). */
  remoteAddress: string | undefined
  host: string | undefined
  /** `Tailscale-User-Login`, set by `tailscale serve` for user-owned clients. */
  login: string | undefined
  method: string
  secFetchSite: string | undefined
  origin: string | undefined
  dev: boolean
  owner: string
  hosts: ReadonlyArray<string>
}

export type AccessResult = { ok: true } | { ok: false; reason: string }

const deny = (reason: string): AccessResult => ({ ok: false, reason })
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

const isLoopback = (a: string | undefined) =>
  !!a && (a === '::1' || a === '127.0.0.1' || /^(::ffff:)?127\.\d+\.\d+\.\d+$/i.test(a))

/** `host[:port]` of a local name (dev only). */
const isLocalHost = (h: string) => LOCAL_NAMES.has(h.replace(/:\d+$/, ''))

/** Pure decision for every request. Defense in depth behind `tailscale serve` (see PLAN.md "Access check"). */
export const checkAccess = (i: AccessInput): AccessResult => {
  // Dev: Nitro runs behind Nuxt's in-process dev proxy, which gives no peer address; a real non-loopback one is still refused.
  const devProxy = i.dev && i.remoteAddress === undefined
  if (!devProxy && !isLoopback(i.remoteAddress)) return deny('Forbidden: not a loopback peer')

  const host = i.host?.trim().toLowerCase()
  const local = !!host && i.dev && isLocalHost(host)
  if (!host || !(local || i.hosts.includes(host))) return deny('Forbidden: unknown host')

  if (i.login !== undefined ? i.login !== i.owner : !local) return deny('Forbidden: not the owner')

  if (i.secFetchSite?.toLowerCase() === 'cross-site') return deny('Forbidden: cross-site request')

  if (!SAFE.has(i.method.toUpperCase())) {
    const site = i.secFetchSite?.toLowerCase()
    if (site !== undefined) {
      if (site !== 'same-origin' && site !== 'none') return deny('Forbidden: cross-site request')
    } else {
      let o: URL | undefined
      try {
        o = i.origin ? new URL(i.origin) : undefined
      } catch {
        /* invalid origin */
      }
      const okOrigin =
        !!o &&
        ((o.protocol === 'https:' && i.hosts.includes(o.host.toLowerCase())) ||
          (i.dev && o.protocol === 'http:' && isLocalHost(o.host.toLowerCase())))
      if (!okOrigin) return deny('Forbidden: cross-site request')
    }
  }
  return { ok: true }
}
