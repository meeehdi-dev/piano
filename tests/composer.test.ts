import { describe, expect, it } from 'vitest'
import { fitComposer } from '../app/utils/composer'

describe('fitComposer', () => {
  it('grows to content under the cap, no pin', () => {
    expect(fitComposer({ contentH: 80, maxH: 300, selEnd: 5, len: 5 })).toEqual({ height: 80, pin: false })
  })
  it('caps and pins when caret is at the end', () => {
    expect(fitComposer({ contentH: 500, maxH: 300, selEnd: 9, len: 9 })).toEqual({ height: 300, pin: true })
  })
  it('caps without pinning when caret is mid-text', () => {
    expect(fitComposer({ contentH: 500, maxH: 300, selEnd: 3, len: 9 })).toEqual({ height: 300, pin: false })
  })
})
