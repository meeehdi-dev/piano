import { describe, expect, it } from 'vitest'
import { navigateHistory, promptHistory } from '../shared/utils/history'

const nav = -1
describe('promptHistory', () => {
  it('newest first, trimmed, no empties', () => expect(promptHistory([' a ', '', 'b', '  '])).toEqual(['b', 'a']))
  it('dedupe keeps newest', () => expect(promptHistory(['a', 'b', 'a'])).toEqual(['a', 'b']))
  it('caps at 100', () => expect(promptHistory(Array.from({ length: 150 }, (_, i) => `m${i}`))).toHaveLength(100))
})
describe('navigateHistory', () => {
  const h = ['new', 'old']
  it('empty history → null', () => expect(navigateHistory(nav, [], -1, '')).toBeNull())
  it('typed text → null', () => expect(navigateHistory(nav, h, -1, 'typed')).toBeNull())
  it('Up walks older, null past the oldest', () => {
    const a = navigateHistory(nav, h, -1, '')!
    expect(a.text).toBe('new')
    const b = navigateHistory(a.index, h, -1, a.text)!
    expect(b.text).toBe('old')
    expect(navigateHistory(b.index, h, -1, b.text)).toBeNull()
  })
  it('Down past 0 returns to the empty input', () => {
    const a = navigateHistory(nav, h, -1, '')!
    expect(navigateHistory(a.index, h, 1, a.text)).toEqual({ index: -1, text: '' })
  })
  it('Down when not browsing → null', () => expect(navigateHistory(nav, h, 1, 'x')).toBeNull())
  it('edited entry stops navigation', () => {
    const a = navigateHistory(nav, h, -1, '')!
    expect(navigateHistory(a.index, h, -1, 'new!')).toBeNull()
    expect(navigateHistory(a.index, h, 1, 'new!')).toBeNull()
    expect(navigateHistory(a.index, h, -1, '')).toEqual({ index: 0, text: 'new' }) // cleared → starts over
  })
})
