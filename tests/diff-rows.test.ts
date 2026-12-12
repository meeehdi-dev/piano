import { describe, expect, it } from 'vitest'
import { diffRows, editRows, unifiedRows } from '../app/utils/diffRows'

const marks = (r: { parts: { text: string; changed: boolean }[] }) =>
  r.parts.filter((p) => p.changed).map((p) => p.text)

describe('diffRows', () => {
  const sample = [
    '    ...',
    ' 23     <div>',
    '-24     <form class="a">',
    '+24     <form class="b">',
    ' 25     <p/>',
  ].join('\n')

  it('parses pi numbered diffs, gap line is context', () => {
    const r = diffRows(sample)
    expect(r.map((x) => [x.sign, x.num])).toEqual([
      [' ', undefined],
      [' ', '23'],
      ['-', '24'],
      ['+', '24'],
      [' ', '25'],
    ])
    expect(r[0]!.parts[0]!.text).toBe('...')
  })

  it('one-to-one lines get word marks and keep the indent', () => {
    const [, , rem, add] = diffRows(sample)
    expect(marks(rem!)).toEqual(['a'])
    expect(marks(add!)).toEqual(['b'])
    expect(rem!.parts.map((p) => p.text).join('')).toBe('    <form class="a">')
  })

  it('two removed, one added: no word marks', () => {
    const r = diffRows('-1 a\n-2 b\n+1 c')
    expect(r.map((x) => x.sign)).toEqual(['-', '-', '+'])
    expect(r.flatMap(marks)).toEqual([])
  })

  it('tabs become spaces', () => expect(diffRows(' 1 \tx')[0]!.parts[0]!.text).toBe('   x'))
})

describe('editRows', () => {
  it('old as -, new as +, no numbers, marks for 1:1', () => {
    const r = editRows([
      { oldText: 'let a = 1', newText: 'let a = 2' },
      { oldText: 'x\ny', newText: 'z' },
    ])
    expect(r.map((x) => x.sign)).toEqual(['-', '+', ' ', '-', '-', '+'])
    expect(r.every((x) => x.num === undefined)).toBe(true)
    expect(marks(r[0]!)).toEqual(['1'])
    expect(marks(r[5]!)).toEqual([])
  })
})

describe('unifiedRows', () => {
  it('numbers lines from hunk headers and drops file headers', () => {
    const text = [
      'diff --git a/x b/x',
      '--- a/x',
      '+++ b/x',
      '@@ -3,2 +3,2 @@',
      ' a',
      '-b',
      '+c',
      '@@ -10 +10,2 @@',
      ' d',
      '+e',
      '',
    ].join('\n')
    expect(unifiedRows(text).map((r) => `${r.sign}${r.num ?? ''}`)).toEqual([' 3', '-4', '+4', ' ', ' 10', '+11'])
  })
})
