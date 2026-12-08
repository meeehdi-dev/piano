import { describe, expect, it } from 'vitest'
import {
  collapse, deleteTokenAt, expand, insertToken, parseAttachmentPath, presentTokens, removeToken, safeName, splitAttachments, tokenFor,
} from '../shared/utils/attachments'

const U = '0b9f6f0e-1c2d-4e3f-8a4b-5c6d7e8f9a0b'
const V = '1b9f6f0e-1c2d-4e3f-8a4b-5c6d7e8f9a0b'
const P = `/var/folders/x/T/piano-${U}/shot.png`
const C = `/tmp/pi-clipboard-${U}.png`

describe('safeName', () => {
  it('sanitizes', () => {
    expect(safeName('../x')).toBe('x')
    expect(safeName('my shot  1.png')).toBe('my-shot-1.png')
    expect(safeName('café.png')).toBe('caf_.png')
    expect(safeName('..')).toBe('file')
    expect(safeName('.')).toBe('file')
    expect(safeName('')).toBe('file')
    expect(safeName('a'.repeat(150))).toHaveLength(100)
  })
})

describe('parseAttachmentPath', () => {
  it('both patterns', () => {
    expect(parseAttachmentPath(P)).toEqual({ path: P, name: 'shot.png', image: true })
    expect(parseAttachmentPath(C)).toEqual({ path: C, name: 'image.png', image: true })
    expect(parseAttachmentPath(`/tmp/piano-${U}/doc.pdf`)?.image).toBe(false)
    expect(parseAttachmentPath(`/tmp/piano-${U}/a.svg`)?.image).toBe(false)
  })
  it('ignores look-alikes', () => {
    expect(parseAttachmentPath(`/tmp/piano-nope/shot.png`)).toBeNull()
    expect(parseAttachmentPath(`tmp/piano-${U}/shot.png`)).toBeNull()
    expect(parseAttachmentPath(`/tmp/piano-${U}/..`)).toBeNull()
    expect(parseAttachmentPath(`/tmp/pi-clipboard-${U}.pdf`)).toBeNull()
    expect(parseAttachmentPath(`${P}x/y`)).toBeNull()
  })
})

describe('splitAttachments', () => {
  it('leaves clean text', () => {
    const r = splitAttachments(`look at ${P} and  ${C} please`)
    expect(r.text).toBe('look at and please')
    expect(r.files.map(f => f.name)).toEqual(['shot.png', 'image.png'])
  })
  it('only whole tokens', () => {
    const t = `see x${P} and ${P}, and tmp/piano-${U}/a.png`
    expect(splitAttachments(t)).toEqual({ text: t, files: [] })
  })
  it('path only', () => expect(splitAttachments(P).text).toBe(''))
})

describe('collapse / expand', () => {
  it('round trips', () => {
    const map = new Map<string, string>()
    const raw = `a ${P} b ${C}\n${P}`
    const shown = collapse(raw, map)
    expect(shown).toBe('a [shot.png] b [image.png]\n[shot.png]')
    expect(expand(shown, map)).toBe(raw)
  })
  it('duplicate names', () => {
    const map = new Map<string, string>()
    expect(tokenFor(map, P)).toBe('[shot.png]')
    expect(tokenFor(map, P)).toBe('[shot.png]')
    expect(tokenFor(map, `/t/piano-${V}/shot.png`)).toBe('[shot (2).png]')
    expect(tokenFor(map, `/t/piano-${U.replace('0b', '2b')}/shot.png`)).toBe('[shot (3).png]')
  })
  it('unmapped tokens stay', () => {
    const map = new Map([['[a.png]', P]])
    expect(expand('[foo] [a.png]', map)).toBe(`[foo] ${P}`)
    expect(collapse('x /etc/passwd', map)).toBe('x /etc/passwd')
  })
})

describe('presentTokens', () => {
  it('text order, no repeats, mapped only', () => {
    const map = new Map([['[a.png]', 'a'], ['[b.png]', 'b']])
    expect(presentTokens('[b.png] [foo] [a.png] [b.png]', map)).toEqual(['[b.png]', '[a.png]'])
  })
})

describe('insertToken', () => {
  const T = '[a]'
  it('empty text', () => expect(insertToken('', 0, 0, T)).toEqual({ text: '[a] ', cursor: 4 }))
  it('middle of a word', () => expect(insertToken('ab', 1, 1, T)).toEqual({ text: 'a [a] b', cursor: 6 }))
  it('next to whitespace', () => expect(insertToken('a b', 1, 1, T)).toEqual({ text: 'a [a] b', cursor: 5 }))
  it('end', () => expect(insertToken('hi', 2, 2, T)).toEqual({ text: 'hi [a] ', cursor: 7 }))
  it('replaces selection', () => expect(insertToken('a XX b', 2, 4, T)).toEqual({ text: 'a [a] b', cursor: 5 }))
  it('start before text', () => expect(insertToken('hi', 0, 0, T)).toEqual({ text: '[a] hi', cursor: 4 }))
})

describe('removeToken', () => {
  it('space after, else before', () => {
    expect(removeToken('a [x] b', '[x]')).toBe('a b')
    expect(removeToken('a [x]', '[x]')).toBe('a')
    expect(removeToken('[x] b', '[x]')).toBe('b')
    expect(removeToken('a', '[x]')).toBe('a')
  })
})

describe('deleteTokenAt', () => {
  const map = new Map([['[x]', 'p']])
  it('hit', () => {
    expect(deleteTokenAt('a [x] b', 5, 'Backspace', map)).toEqual({ text: 'a  b', cursor: 2 })
    expect(deleteTokenAt('a [x] b', 2, 'Delete', map)).toEqual({ text: 'a  b', cursor: 2 })
  })
  it('miss', () => {
    expect(deleteTokenAt('a [x] b', 2, 'Backspace', map)).toBeNull()
    expect(deleteTokenAt('a [x] b', 5, 'Delete', map)).toBeNull()
    expect(deleteTokenAt('a [y]', 5, 'Backspace', map)).toBeNull()
  })
})
