import { describe, expect, it } from 'vitest'
import { contextHint, contextLabel, formatTokens } from '../app/utils/usage'

describe('formatTokens', () => {
  it('matches pi', () => {
    expect([999, 1000, 9999, 10000, 999999, 1e6, 1e7].map(formatTokens)).toEqual([
      '999',
      '1.0k',
      '10.0k',
      '10k',
      '1000k',
      '1.0M',
      '10M',
    ])
  })
})

describe('contextLabel', () => {
  it('window + tokens', () => {
    expect(contextLabel(50000, 200000, false)).toEqual({
      text: '25.0%/200k',
      color: undefined,
      pct: 25,
      used: '50k',
      max: '200k',
    })
    expect(contextLabel(50000, 200000, true).text).toBe('25.0%/200k (auto)')
  })
  it('window, unknown tokens', () => {
    expect(contextLabel(null, 200000, false)).toEqual({ text: '?/200k' })
    expect(contextLabel(null, 200000, true)).toEqual({ text: '?/200k (auto)' })
  })
  it('no window', () => {
    expect(contextLabel(1500, undefined, false)).toEqual({ text: '1.5k' })
    expect(contextLabel(1500, undefined, true)).toEqual({ text: '1.5k (auto)' })
    expect(contextLabel(null, undefined, false)).toEqual({ text: '?' })
    expect(contextLabel(null, undefined, true)).toEqual({ text: '? (auto)' })
  })
  it('colors', () => {
    expect(contextLabel(70, 100, false).color).toBeUndefined()
    expect(contextLabel(70.1, 100, false).color).toBe('warning')
    expect(contextLabel(90, 100, false).color).toBe('warning')
    expect(contextLabel(90.1, 100, false).color).toBe('error')
  })
})

describe('used and max', () => {
  it('0 tokens', () => {
    expect(contextLabel(0, 200000, false)).toMatchObject({ pct: 0, used: '0', max: '200k' })
  })
  it('tokens over the max are not clamped', () => {
    expect(contextLabel(250000, 200000, false)).toMatchObject({ pct: 100, used: '250k', max: '200k' })
  })
  it('absent when a value is unknown', () => {
    for (const label of [
      contextLabel(null, 200000, false),
      contextLabel(1500, undefined, false),
      contextLabel(1500, 0, false),
      contextLabel(null, undefined, false),
    ]) {
      expect(label).not.toHaveProperty('used')
      expect(label).not.toHaveProperty('max')
    }
  })
})

describe('pct', () => {
  it('used percent, clamped, undefined when unknown', () => {
    expect(contextLabel(50000, 200000, false).pct).toBe(25)
    expect(contextLabel(300, 100, false).pct).toBe(100)
    expect(contextLabel(null, 200000, false).pct).toBeUndefined()
    expect(contextLabel(1500, undefined, false).pct).toBeUndefined()
  })
})

describe('contextHint', () => {
  it('tokens and window', () => {
    expect(contextHint(84000, 42)).toBe('84k tokens in context (42%)')
    expect(contextHint(84000, 42.4)).toBe('84k tokens in context (42%)')
  })
  it('unknown window', () => {
    expect(contextHint(84000, undefined)).toBe('84k tokens in context')
  })
  it('no text without tokens', () => {
    expect(contextHint(null, undefined)).toBeUndefined()
    expect(contextHint(undefined, undefined)).toBeUndefined()
    expect(contextHint(0, 0)).toBeUndefined()
  })
})
