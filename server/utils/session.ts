import type { H3Event } from 'h3'
import { getAuthKit } from './auth'

export const getOwnerSession = async (event: H3Event) =>
  (await getAuthKit()).auth.api.getSession({ headers: new Headers(getRequestHeaders(event) as Record<string, string>) })

/** The signed-in owner, or a 401. */
export const requireUser = async (event: H3Event) => {
  const session = await getOwnerSession(event)
  if (!session) throw createError({ statusCode: 401, message: 'Sign in required' })
  return session.user
}

/** Client IP: Cloudflare header; outside production also x-forwarded-for; else the socket address. */
export const clientIp = (event: H3Event) =>
  getRequestHeader(event, 'cf-connecting-ip')
  || (import.meta.dev ? getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() : undefined)
  || event.node.req.socket.remoteAddress
  || 'unknown'
