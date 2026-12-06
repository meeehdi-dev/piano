import { describe, expect, it } from 'vitest'
import { canRegisterPasskey, generateSetupCode, isSetupMode, LOCKOUT_FAILURES, makeSetupGate, RATE_MAX, RATE_WINDOW_MS } from '../server/services/SetupGate'
import { buildSetupState } from '../server/utils/setupState'

const mk = (o: { owner?: boolean; token?: string; t?: { v: number } } = {}) => {
  const t = o.t ?? { v: 1_000_000 }
  const gate = makeSetupGate({ envToken: o.token, secret: 's'.repeat(32), ownerExists: () => !!o.owner, now: () => t.v })
  return { gate, t }
}
const ip = (n: number) => `10.0.0.${n}`

describe('setup mode truth table', () => {
  it.each([
    [false, false, true],
    [false, true, true],
    [true, false, false],
    [true, true, true],
  ])('owner=%s token=%s → %s', (owner, token, expected) => {
    expect(isSetupMode(owner, token)).toBe(expected)
    expect(mk({ owner, token: token ? 'tok' : undefined }).gate.setupMode()).toBe(expected)
  })
})

describe('generated code', () => {
  it('only without owner and without env token', () => {
    expect(mk().gate.generatedCode).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/)
    expect(mk({ owner: true }).gate.generatedCode).toBeUndefined()
    expect(mk({ token: 'tok' }).gate.generatedCode).toBeUndefined()
    expect(mk({ owner: true, token: 'tok' }).gate.generatedCode).toBeUndefined()
  })
  it('is new each time', () => {
    expect(generateSetupCode()).not.toBe(generateSetupCode())
  })
})

describe('grant', () => {
  it('fails with empty or wrong code, works with the right one (case/dash insensitive)', () => {
    const { gate } = mk()
    expect(gate.grant(ip(1), '')).toEqual({ ok: false, reason: 'invalid' })
    expect(gate.grant(ip(1), 'AAAA-BBBB')).toEqual({ ok: false, reason: 'invalid' })
    const r = gate.grant(ip(1), gate.generatedCode!.toLowerCase().replaceAll('-', ' '))
    expect(r.ok).toBe(true)
  })
  it('env token is the code in recovery; generated code does not exist then', () => {
    const { gate } = mk({ owner: true, token: 'my-token' })
    expect(gate.grant(ip(1), 'nope').ok).toBe(false)
    expect(gate.grant(ip(1), 'my-token').ok).toBe(true)
  })
  it('is closed when setup mode is off', () => {
    expect(mk({ owner: true }).gate.grant(ip(1), 'x')).toEqual({ ok: false, reason: 'closed' })
  })
  it('rate limits per IP: 5 per 15 min, then recovers', () => {
    const { gate, t } = mk()
    for (let i = 0; i < RATE_MAX; i++) expect(gate.grant(ip(1), 'bad')).toEqual({ ok: false, reason: 'invalid' })
    expect(gate.grant(ip(1), gate.generatedCode!)).toEqual({ ok: false, reason: 'rate_limited' })
    expect(gate.grant(ip(2), gate.generatedCode!).ok).toBe(true)
    t.v += RATE_WINDOW_MS + 1
    expect(gate.grant(ip(1), gate.generatedCode!).ok).toBe(true)
  })
  it('locks out after 20 failures, even for the right code and other IPs', () => {
    const { gate } = mk()
    for (let i = 0; i < LOCKOUT_FAILURES; i++) gate.grant(ip(100 + i), 'bad')
    expect(gate.grant(ip(1), gate.generatedCode!)).toEqual({ ok: false, reason: 'locked' })
  })
  it('cookie is single-use, expires, and rejects tampering', () => {
    const { gate, t } = mk()
    const r = gate.grant(ip(1), gate.generatedCode!)
    if (!r.ok) throw new Error('grant failed')
    expect(gate.check(r.cookie)).toBe(true)
    expect(gate.check(r.cookie + 'x')).toBe(false)
    expect(gate.check(undefined)).toBe(false)
    gate.consume(r.cookie)
    expect(gate.check(r.cookie)).toBe(false)
    const r2 = gate.grant(ip(1), gate.generatedCode!)
    if (!r2.ok) throw new Error('grant failed')
    t.v += r2.maxAge * 1000 + 1
    expect(gate.check(r2.cookie)).toBe(false)
  })
  it('a cookie signed with another secret is refused', () => {
    const a = mk().gate
    const b = mk().gate
    const r = a.grant(ip(1), a.generatedCode!)
    if (!r.ok) throw new Error('grant failed')
    expect(b.check(r.cookie)).toBe(false)
  })
})

describe('registration guard', () => {
  const now = 10_000_000_000
  const fresh = 86400
  it('refused with no grant and a stale or missing session', () => {
    expect(canRegisterPasskey({ grantValid: false, freshAgeSec: fresh, now })).toBe(false)
    expect(canRegisterPasskey({ grantValid: false, sessionCreatedAt: now - (fresh + 1) * 1000, freshAgeSec: fresh, now })).toBe(false)
  })
  it('allowed with a grant or a fresh session', () => {
    expect(canRegisterPasskey({ grantValid: true, freshAgeSec: fresh, now })).toBe(true)
    expect(canRegisterPasskey({ grantValid: false, sessionCreatedAt: new Date(now - 1000), freshAgeSec: fresh, now })).toBe(true)
  })
})

describe('buildSetupState', () => {
  const base = { ownerExists: true, setupMode: false, unlocked: false, signedIn: false, freshSession: false }
  const access = { userId: 'u', kind: 'claude_code', provider: 'claude-code', modelId: 'm', thinkingLevel: null, hasSecret: true, updatedAt: 5, secret: 'sk-LEAK' } as never
  it('hides passkeys, model access and default model without a session', () => {
    const s = buildSetupState(base, { passkeys: 3, access })
    expect(s).toMatchObject({ passkeys: 0, modelAccess: null, defaultModel: null })
    expect(JSON.stringify(s)).not.toContain('LEAK')
  })
  it('with a session: metadata only, no secret', () => {
    const s = buildSetupState({ ...base, signedIn: true }, { passkeys: 2, access })
    expect(s).toMatchObject({ passkeys: 2, modelAccess: { kind: 'claude_code', tokenCreatedAt: 5 }, defaultModel: { modelId: 'm' } })
    expect(JSON.stringify(s)).not.toMatch(/LEAK|secret/i)
  })
})
