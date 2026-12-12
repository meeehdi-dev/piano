import { describe, expect, it } from 'vitest'
import { parseFrontmatter, spliceFrontmatter } from '../server/utils/frontmatter'

const file = `---
# keep me
name: a
description: >
  folded
  text
metadata:
  x: 1
tools: read, bash
---

Body here
`

describe('spliceFrontmatter', () => {
  it('replaces one key and keeps every other line', () => {
    const out = spliceFrontmatter(file, { name: 'b' })
    expect(out).toBe(file.replace('name: a', 'name: b'))
  })
  it('replaces a key with continuation lines and removes keys', () => {
    const out = spliceFrontmatter(file, { description: 'one line', tools: undefined })
    expect(out).toBe('---\n# keep me\nname: a\ndescription: one line\nmetadata:\n  x: 1\n---\n\nBody here\n')
  })
  it('appends new keys before the closing ---', () => {
    expect(spliceFrontmatter(file, { mode: 'primary' })).toBe(
      file.replace('tools: read, bash\n', 'tools: read, bash\nmode: primary\n'),
    )
  })
  it('replaces the body only when given', () => {
    expect(spliceFrontmatter(file, {}, 'New\n')).toBe(file.replace('Body here\n', 'New\n'))
    expect(spliceFrontmatter(file, {})).toBe(file)
  })
  it('creates a block when missing and keeps CRLF', () => {
    expect(spliceFrontmatter('text\n', { a: 'x' })).toBe('---\na: x\n---\n\ntext\n')
    const crlf = '---\r\nname: a\r\n---\r\nB\r\n'
    expect(spliceFrontmatter(crlf, { name: 'z', mode: 'all' })).toBe('---\r\nname: z\r\nmode: all\r\n---\r\nB\r\n')
  })
  it('round-trips through parseFrontmatter and quotes risky values', () => {
    const out = spliceFrontmatter(file, { description: 'a: b', tools: ['x', 'y'] })
    expect(parseFrontmatter(out).attrs).toMatchObject({ description: 'a: b', tools: ['x', 'y'] })
  })
  it('throws on an unclosed block', () => {
    expect(() => spliceFrontmatter('---\nname: a\n', { name: 'b' })).toThrow()
  })
})
