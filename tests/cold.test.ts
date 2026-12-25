import { describe, expect, it } from 'vitest'
import { isCold } from '../app/utils/cold'

const now = Date.parse('2026-01-01T12:00:00.000Z')
const hourAgo = Date.parse('2026-01-01T11:00:00.000Z')

describe('isCold', () => {
  it('starts at exactly 1 hour', () => {
    expect(isCold({ status: 'idle', updatedAt: hourAgo + 1 }, now)).toBe(false)
    expect(isCold({ status: 'idle', updatedAt: hourAgo }, now)).toBe(true)
    expect(isCold({ status: 'idle', updatedAt: hourAgo - 1 }, now)).toBe(true)
  })
  it.each([
    ['idle', true],
    ['running', false],
    ['blocked', false],
    ['done', false],
  ] as const)('an old %s chat: %s', (status, cold) => {
    expect(isCold({ status, updatedAt: Date.parse('2025-12-31T12:00:00.000Z') }, now)).toBe(cold)
  })
})
