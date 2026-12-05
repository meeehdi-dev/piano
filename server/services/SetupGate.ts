import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Setup gate: plain module with in-memory state (no Effect layer). Pure and injectable so tests
 * can drive it. The code is never stored, logged or put in errors.
 */
export const GRANT_COOKIE = 'piano_setup_grant'
export const GRANT_TTL_MS = 5 * 60_000
export const RATE_WINDOW_MS = 15 * 60_000
export const RATE_MAX = 5
export const LOCKOUT_FAILURES = 20

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Setup mode: no owner yet, or recovery via SETUP_TOKEN. */
export const isSetupMode = (ownerExists: boolean, hasEnvToken: boolean) => !ownerExists || hasEnvToken

/** 128 random bits as base32 (26 chars), grouped `XXXX-XXXX-…`. */
export const generateSetupCode = (rand: (n: number) => Buffer = randomBytes): string => {
  const bytes = rand(16)
  let bits = 0n
  for (const b of bytes) bits = (bits << 8n) | BigInt(b)
  bits <<= 2n // 128 → 130 bits = 26 × 5
  let out = ''
  for (let i = 25; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)]
  return out.match(/.{1,4}/g)!.join('-')
}

const digest = (s: string) => createHash('sha256').update(s).digest()
const safeEq = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
const normalize = (s: string) => s.replace(/[\s-]/g, '').toUpperCase()

/** Registration needs a valid grant OR a session created less than `freshAgeSec` ago. */
export const canRegisterPasskey = (a: { grantValid: boolean; sessionCreatedAt?: number | Date; freshAgeSec: number; now: number }) =>
  a.grantValid || (a.sessionCreatedAt !== undefined && a.now - new Date(a.sessionCreatedAt).getTime() < a.freshAgeSec * 1000)

export type GrantResult =
  | { ok: true; cookie: string; maxAge: number }
  | { ok: false; reason: 'closed' | 'locked' | 'rate_limited' | 'invalid' }

export interface GateOptions {
  /** SETUP_TOKEN, already trimmed. */
  envToken?: string | undefined
  /** Signs grant cookies. */
  secret: string
  /** True once a passkey is registered. */
  ownerExists: () => boolean
  now?: () => number
  rand?: (n: number) => Buffer
}

export const makeSetupGate = (opts: GateOptions) => {
  const now = opts.now ?? Date.now
  const rand = opts.rand ?? randomBytes
  const envToken = opts.envToken || undefined
  // Only without an owner and without the env token; new on every boot.
  const generated = !opts.ownerExists() && !envToken ? generateSetupCode(rand) : undefined

  const attempts = new Map<string, Array<number>>()
  const grants = new Map<string, number>()
  let failures = 0

  const setupMode = () => isSetupMode(opts.ownerExists(), !!envToken)
  const sign = (nonce: string) => createHmac('sha256', opts.secret).update(`grant:${nonce}`).digest('base64url')
  const nonceOf = (cookie: string | undefined | null) => {
    if (!cookie) return undefined
    const [nonce, sig, extra] = cookie.split('.')
    if (!nonce || !sig || extra !== undefined || !safeEq(sig, sign(nonce))) return undefined
    return nonce
  }
  const prune = () => {
    const t = now()
    for (const [n, exp] of grants) if (exp <= t) grants.delete(n)
    for (const [ip, ts] of attempts) if (ts.every((x) => t - x >= RATE_WINDOW_MS)) attempts.delete(ip)
  }

  return {
    /** The boot code, only when no owner and no env token. */
    generatedCode: generated,
    hasEnvToken: !!envToken,
    setupMode,
    grant(ip: string, code: string): GrantResult {
      prune()
      if (!setupMode()) return { ok: false, reason: 'closed' }
      if (failures >= LOCKOUT_FAILURES) return { ok: false, reason: 'locked' }
      const recent = (attempts.get(ip) ?? []).filter((t) => now() - t < RATE_WINDOW_MS)
      if (recent.length >= RATE_MAX) return { ok: false, reason: 'rate_limited' }
      attempts.set(ip, [...recent, now()])
      const ok = envToken ? safeEq(code.trim(), envToken) : generated ? safeEq(normalize(code), normalize(generated)) : false
      if (!ok) {
        failures++
        return { ok: false, reason: 'invalid' }
      }
      const nonce = rand(16).toString('base64url')
      grants.set(nonce, now() + GRANT_TTL_MS)
      return { ok: true, cookie: `${nonce}.${sign(nonce)}`, maxAge: GRANT_TTL_MS / 1000 }
    },
    check(cookie: string | undefined | null): boolean {
      const nonce = nonceOf(cookie)
      const exp = nonce ? grants.get(nonce) : undefined
      return exp !== undefined && exp > now() && setupMode()
    },
    /** Single use: call after a successful registration. */
    consume(cookie: string | undefined | null) {
      const nonce = nonceOf(cookie)
      if (nonce) grants.delete(nonce)
    },
  }
}

export type SetupGate = ReturnType<typeof makeSetupGate>
