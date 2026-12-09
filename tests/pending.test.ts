import { describe, expect, it } from 'vitest'
import { dropCleared } from '../app/utils/pending'

const p = (text: string, queued: boolean) => ({ text, queued })

describe('dropCleared', () => {
  it('drops one queued match per cleared text', () => {
    expect(dropCleared([p('a', true), p('a', true), p('b', true)], ['a'])).toEqual([p('a', true), p('b', true)])
  })
  it('drops an un-queued optimistic row too (send response not back yet)', () => {
    expect(dropCleared([p('a', false), p('b', true)], ['a'])).toEqual([p('b', true)])
  })
  it('prefers the queued one', () => {
    expect(dropCleared([p('a', false), p('a', true)], ['a'])).toEqual([p('a', false)])
  })
  it('ignores texts it does not know', () => {
    expect(dropCleared([p('a', true)], ['x'])).toEqual([p('a', true)])
  })
})
