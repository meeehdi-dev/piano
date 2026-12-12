import { describe, expect, it } from 'vitest'
import { findPaths, parseFileRef } from '../shared/utils/filePaths'

const paths = (t: string, whole = false) => findPaths(t, { whole }).map((f) => [f.path, f.line])

describe('findPaths', () => {
  it.each([
    ['foo.ts:12:3', true, [['foo.ts', 12]]],
    ['see src/a.ts.', false, [['src/a.ts', undefined]]],
    ['(src/a.ts)', false, [['src/a.ts', undefined]]],
    [
      'open ~/x and ./y/z.ts#L4-L9',
      false,
      [
        ['~/x', undefined],
        ['./y/z.ts', 4],
      ],
    ],
    ['https://x/y', false, []],
    ['www.x.com/a', false, []],
    ['//c', false, []],
    ['{"path": "/a/b"}', false, [['/a/b', undefined]]],
    ['call console.log now', false, []],
    ['console.log', true, [['console.log', undefined]]],
    // documented: regex-looking text is accepted, a path viewer will just fail to open it
    ['/regex/', false, [['/regex/', undefined]]],
    ['(server/documents/cleanup.ts:76-89).', false, [['server/documents/cleanup.ts', 76]]],
    ['a.ts:5-9', true, [['a.ts', 5]]],
  ])('%s (whole=%s)', (t, whole, want) => expect(paths(t, whole)).toEqual(want))

  it('reports offsets excluding trailing punctuation', () => {
    const t = 'at src/a.ts:12, ok'
    const [f] = findPaths(t)
    expect(t.slice(f!.start, f!.end)).toBe('src/a.ts:12')
  })

  it('caps results at 200', () => expect(findPaths('a/b '.repeat(300))).toHaveLength(200))
})

describe('parseFileRef', () => {
  it.each([
    ['src/a.ts', { path: 'src/a.ts' }],
    ['./a.ts#L12', { path: './a.ts', line: 12 }],
    ['#L12-L20', null],
    ['x.ts#L12-L20', { path: 'x.ts', line: 12, lineEnd: 20 }],
    ['x.ts:76-89', { path: 'x.ts', line: 76, lineEnd: 89 }],
    ['x.ts:9-3', { path: 'x.ts', line: 9 }],
    ['/abs/a.ts:3:1', { path: '/abs/a.ts', line: 3 }],
    ['~/x.md', { path: '~/x.md' }],
    ['a%20b.ts', { path: 'a b.ts' }],
    ['#intro', null],
    ['https://x', null],
    ['//cdn/x', null],
    ['mailto:a@b', null],
    ['?q=1', null],
    ['javascript:alert(1)', null],
    ['C:/x', null],
    ['', null],
    ['/', null],
    ['~', null],
    ['.', null],
    ['..', null],
  ])('%s', (s, want) => expect(parseFileRef(s)).toEqual(want))
})
