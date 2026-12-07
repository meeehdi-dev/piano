import { describe, expect, it } from 'vitest'
import { parseTitleIcon } from '../server/services/Pi'

describe('parseTitleIcon', () => {
  it('two lines', () => expect(parseTitleIcon('Launch the app\nrocket')).toEqual({ title: 'Launch the app', icon: 'rocket' }))
  it('title only', () => expect(parseTitleIcon('Just a title')).toEqual({ title: 'Just a title' }))
  it('invalid icon', () => expect(parseTitleIcon('T\nnot-a-real-icon-xyz')).toEqual({ title: 'T' }))
  it('prefixes', () => expect(parseTitleIcon('Title: Hello\nIcon: Rocket')).toEqual({ title: 'Hello', icon: 'rocket' }))
  it('fenced', () => expect(parseTitleIcon('```\nHello\n\nrocket\n```')).toEqual({ title: 'Hello', icon: 'rocket' }))
  it('empty', () => expect(parseTitleIcon('')).toEqual({ title: '' }))
})
