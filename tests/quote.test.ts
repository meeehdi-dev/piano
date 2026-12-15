import { describe, expect, it } from 'vitest'
import { quoteReply } from '../app/utils/quote'

describe('quoteReply', () => {
  it('quotes into an empty draft', () => expect(quoteReply('', 'hi')).toBe('> hi\n\n'))
  it('appends to an existing draft', () => expect(quoteReply('hello  \n', 'hi')).toBe('hello\n\n> hi\n\n'))
  it('quotes every line', () => expect(quoteReply('', 'a\nb')).toBe('> a\n> b\n\n'))
  it('blank lines become >', () => expect(quoteReply('', 'a\n\nb')).toBe('> a\n>\n> b\n\n'))
  it('normalizes CRLF', () => expect(quoteReply('', 'a\r\nb')).toBe('> a\n> b\n\n'))
  it('whitespace-only selection leaves the draft', () => expect(quoteReply('x ', ' \r\n ')).toBe('x '))
})
