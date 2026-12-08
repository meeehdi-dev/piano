import { describe, expect, it } from 'vitest'
import { hardBreaks } from '../app/utils/breaks'

describe('hardBreaks', () => {
  it('adds breaks to lines with a following line', () => {
    expect(hardBreaks('a\nb\nc')).toBe('a  \nb  \nc')
  })
  it('leaves blank and last lines alone', () => {
    expect(hardBreaks('a\n\nb\n')).toBe('a  \n\nb  \n')
  })
  it('skips fenced blocks', () => {
    expect(hardBreaks('x\n```ts\na\nb\n```\ny\nz')).toBe('x  \n```ts\na\nb\n```\ny  \nz')
    expect(hardBreaks('x\n~~~\na\nb\n~~~\ny')).toBe('x  \n~~~\na\nb\n~~~\ny')
  })
  it('unclosed fence runs to the end', () => {
    expect(hardBreaks('x\n```\na\nb')).toBe('x  \n```\na\nb')
  })
  it('shorter fence does not close a longer one', () => {
    expect(hardBreaks('````\na\n```\nb\n````\nc\nd')).toBe('````\na\n```\nb\n````\nc  \nd')
  })
  it('list and heading lines', () => {
    expect(hardBreaks('# h\n- a\n- b')).toBe('# h  \n- a  \n- b')
  })
})
