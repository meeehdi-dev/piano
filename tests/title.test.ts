import { describe, expect, it } from 'vitest'
import { parseTitleIcon } from '../server/services/Pi'

describe('parseTitleIcon', () => {
  it('two lines', () =>
    expect(parseTitleIcon('Launch the app\nrocket')).toEqual({ title: 'Launch the app', icon: 'rocket' }))
  it('title only', () => expect(parseTitleIcon('Just a title')).toEqual({ title: 'Just a title' }))
  it('invalid icon', () => expect(parseTitleIcon('T\nnot-a-real-icon-xyz')).toEqual({ title: 'T' }))
  it('prefixes', () => expect(parseTitleIcon('Title: Hello\nIcon: Rocket')).toEqual({ title: 'Hello', icon: 'rocket' }))
  it('fenced', () => expect(parseTitleIcon('```\nHello\n\nrocket\n```')).toEqual({ title: 'Hello', icon: 'rocket' }))
  it('empty', () => expect(parseTitleIcon('')).toEqual({ title: '' }))
  it('json', () =>
    expect(parseTitleIcon('{"title":"Launch the app","icon":"rocket"}')).toEqual({
      title: 'Launch the app',
      icon: 'rocket',
    }))
  it('fenced json with prose', () =>
    expect(parseTitleIcon('Sure:\n```json\n{"title":"Launch the app","icon":"rocket"}\n```\nDone')).toEqual({
      title: 'Launch the app',
      icon: 'rocket',
    }))
  it('json invalid icon', () =>
    expect(parseTitleIcon('{"title":"T","icon":"not-a-real-icon-xyz"}')).toEqual({ title: 'T' }))
  it('broken json', () => expect(() => parseTitleIcon('{"title": "Hi"')).not.toThrow())
  it('Line N', () =>
    expect(parseTitleIcon('Line 1: Fix login bug\nLine 2: bug')).toEqual({ title: 'Fix login bug', icon: 'bug' }))
  it('numbered', () =>
    expect(parseTitleIcon('1. Conversation title: Fix login bug\n2. Icon: bug')).toEqual({
      title: 'Fix login bug',
      icon: 'bug',
    }))
  it('1)', () => expect(parseTitleIcon('1) Deploy script')).toEqual({ title: 'Deploy script' }))
  it('year survives', () => expect(parseTitleIcon('2024 roadmap')).toEqual({ title: '2024 roadmap' }))
})
