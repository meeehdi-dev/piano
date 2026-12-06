import { Effect } from 'effect'
import { loadConfig } from '../services/Config'
import { checkAccess } from '../utils/access'

// Config is env-only and fixed for the process; read once.
let config: ReturnType<typeof readConfig> | undefined
const readConfig = () => Effect.runPromise(loadConfig)

export default defineEventHandler(async (event) => {
  const cfg = await (config ??= readConfig())
  const h = (n: string) => getRequestHeader(event, n)
  const res = checkAccess({
    remoteAddress: event.node.req.socket.remoteAddress,
    host: h('host'),
    login: h('tailscale-user-login'),
    method: event.method,
    secFetchSite: h('sec-fetch-site'),
    origin: h('origin'),
    dev: import.meta.dev,
    owner: cfg.owner,
    hosts: cfg.hosts,
  })
  if (!res.ok) {
    console.warn(`[piano] access denied: ${res.reason} (login=${h('tailscale-user-login') ?? '-'})`)
    throw createError({ statusCode: 403, message: res.reason })
  }
})
