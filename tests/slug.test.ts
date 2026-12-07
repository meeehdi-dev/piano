import { describe, expect, it } from 'vitest'
import { slug } from '../app/utils/slug'

describe('slug', () => {
  it('lowercases and collapses', () => expect(slug('  Fix: the  Bug!! ')).toBe('fix-the-bug'))
  it('empty when unusable', () => expect(slug('???')).toBe(''))
  it('caps at 50 without trailing dash', () => {
    const r = slug(`${'a'.repeat(49)} bbb`)
    expect(r.length).toBeLessThanOrEqual(50)
    expect(r.endsWith('-')).toBe(false)
  })
})
