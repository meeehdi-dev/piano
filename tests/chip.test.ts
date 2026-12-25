import { describe, expect, it } from 'vitest'
import { chipAction } from '../app/utils/chip'

describe('chipAction', () => {
  it.each([
    ['plain chip', { linked: false, modifier: false, selected: false }, 'copy'],
    ['linked chip', { linked: true, modifier: false, selected: false }, 'copy'],
    ['linked chip with modifier', { linked: true, modifier: true, selected: false }, 'open'],
    ['plain chip with modifier', { linked: false, modifier: true, selected: false }, 'copy'],
    ['selected text', { linked: false, modifier: false, selected: true }, 'none'],
    ['selected text in a linked chip', { linked: true, modifier: false, selected: true }, 'none'],
  ])('%s', (_, click, action) => expect(chipAction(click)).toBe(action))
})
