import { describe, expect, it } from 'vitest'
import { normalizeMessage } from '../app/utils/normalize'

describe('normalizeMessage', () => {
  it('removes trailing spaces and tabs per line', () => expect(normalizeMessage('a  \nb\t\t\nc')).toBe('a\nb\nc'))
  it('trims both ends', () => expect(normalizeMessage('\n  a  \n\n')).toBe('a'))
  it('keeps inner indentation', () => expect(normalizeMessage('a\n    b\n\tc')).toBe('a\n    b\n\tc'))
  it('whitespace-only becomes empty', () => expect(normalizeMessage(' \t\n  \n')).toBe(''))
})
