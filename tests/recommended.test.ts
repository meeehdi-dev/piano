import { describe, expect, it } from 'vitest'
import { recommendedFor } from '../shared/utils/recommended'

const args = { questions: [{ id: 'a', prompt: 'A?', options: ['x', 'y'], recommended: 'y' }, { id: 'b', prompt: 'B?', options: ['x'], recommended: 'Other…' }] }
describe('recommendedFor', () => {
  it('matches title and option', () => expect(recommendedFor(args, '(1/2) A?', ['x', 'y', 'Other…'])).toBe('y'))
  it('rejects wrong prompt, index, count', () => {
    expect(recommendedFor(args, '(1/2) B?', ['y'])).toBeUndefined()
    expect(recommendedFor(args, '(3/2) A?', ['y'])).toBeUndefined()
    expect(recommendedFor(args, '(1/3) A?', ['y'])).toBeUndefined()
  })
  it('rejects Other… and options not offered', () => {
    expect(recommendedFor(args, '(2/2) B?', ['x', 'Other…'])).toBeUndefined()
    expect(recommendedFor(args, '(1/2) A?', ['x'])).toBeUndefined()
  })
  it('tolerates junk args', () => expect(recommendedFor(undefined, '(1/1) A?', ['x'])).toBeUndefined())
})
