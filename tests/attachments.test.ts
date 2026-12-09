import { describe, expect, it } from 'vitest'
import {
  parseAttachmentPath, safeName, splitAttachments, tokenFor,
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

describe('tokenFor', () => {
  it('duplicate names', () => {
    const map = new Map<string, string>()
    expect(tokenFor(map, P)).toBe('[shot.png]')
    expect(tokenFor(map, P)).toBe('[shot.png]')
    expect(tokenFor(map, `/t/piano-${V}/shot.png`)).toBe('[shot (2).png]')
    expect(tokenFor(map, `/t/piano-${U.replace('0b', '2b')}/shot.png`)).toBe('[shot (3).png]')
  })
})
