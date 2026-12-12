import { describe, expect, it } from 'vitest'
import { contextLabel, formatTokens, remaining, remainingColor, timeLeft } from '../app/utils/usage'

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
    expect(contextLabel(50000, 200000, false)).toEqual({ text: '25.0%/200k', color: undefined, pct: 25 })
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

describe('pct', () => {
  it('used percent, clamped, undefined when unknown', () => {
    expect(contextLabel(50000, 200000, false).pct).toBe(25)
    expect(contextLabel(300, 100, false).pct).toBe(100)
    expect(contextLabel(null, 200000, false).pct).toBeUndefined()
    expect(contextLabel(1500, undefined, false).pct).toBeUndefined()
  })
})

describe('remaining', () => {
  it('clamps', () => {
    expect([0, 100, 150, -5, 30].map(remaining)).toEqual([100, 0, 0, 100, 70])
  })
  it('colors', () => {
    expect([0, 9.9, 10, 29.9, 30, 100].map(remainingColor)).toEqual([
      'error',
      'error',
      'warning',
      'warning',
      'primary',
      'primary',
    ])
  })
})

describe('timeLeft', () => {
  it.each([
    [3 * 86_400_000 + 4 * 3_600_000 + 59_000, '3d 4h'],
    [2 * 3_600_000 + 14 * 60_000, '2h 14m'],
    [12 * 60_000, '12m'],
    [59_000, '<1m'],
    [0, '<1m'],
    [-5000, '<1m'],
  ])('%i ms ahead -> %s', (d, out) => {
    expect(timeLeft(1_000_000 + d, 1_000_000)).toBe(out)
  })
})
