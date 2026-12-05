import { GRANT_COOKIE } from '../../services/SetupGate'
const MESSAGES = {
  closed: [404, 'Setup is not available'],
  locked: [403, 'Too many wrong codes. Restart the server to try again'],
  rate_limited: [429, 'Too many attempts. Try again in a few minutes'],
  invalid: [401, 'That code didn’t work'],
} as const

export default defineEventHandler(async (event) => {
  const body = await readBody<{ code?: unknown }>(event).catch(() => undefined)
  if (typeof body?.code !== 'string' || !body.code.trim() || body.code.length > 256) {
    throw createError({ statusCode: 400, message: 'Enter the setup code' })
  }
  const { gate, cookieOpts } = await getAuthKit()
  const r = gate.grant(clientIp(event), body.code)
  if (!r.ok) {
    const [statusCode, message] = MESSAGES[r.reason]
    throw createError({ statusCode, message })
  }
  setCookie(event, GRANT_COOKIE, r.cookie, { ...cookieOpts, maxAge: r.maxAge })
  return { ok: true }
})
