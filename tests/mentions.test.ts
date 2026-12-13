import { describe, expect, it } from 'vitest'
import type { Agent } from '../shared/types/agent'
import type { Project } from '../shared/types/project'
import { mentionItems, mentionRanges, mentionToken } from '../app/utils/mentions'

const known = new Set(['piano', 'my repo', 'x', 'a.b'])
const ranges = (t: string) => mentionRanges(t, (n) => known.has(n.toLowerCase())).map((r) => t.slice(r.from, r.to))

describe('mentionToken', () => {
  it('quotes only names pi would not take bare', () => {
    expect(mentionToken('piano')).toBe('@piano')
    expect(mentionToken('a.b-c_d')).toBe('@a.b-c_d')
    expect(mentionToken('My repo')).toBe('@"My repo"')
    expect(mentionToken('a.')).toBe('@"a."')
  })
})

describe('mentionRanges', () => {
  it('finds known mentions at the start and after whitespace or (', () => {
    expect(ranges('@piano hi')).toEqual(['@piano'])
    expect(ranges('ask @piano (@x) now')).toEqual(['@piano', '@x'])
  })
  it('ignores emails, paths and unknown names', () => {
    expect(ranges('a@piano.com')).toEqual([])
    expect(ranges('@x/y')).toEqual([])
    expect(ranges('@x.y/z')).toEqual([])
    expect(ranges('@unknown')).toEqual([])
  })
  it('leaves a trailing dot out', () => {
    expect(ranges('see @piano.')).toEqual(['@piano'])
    expect(ranges('@a.b.')).toEqual(['@a.b'])
  })
  it('handles quoted names and case', () => {
    expect(ranges('go @"My repo" now')).toEqual(['@"My repo"'])
    expect(ranges('@PIANO')).toEqual(['@PIANO'])
  })
  it('caps at 200', () => {
    expect(mentionRanges('@x '.repeat(300), () => true)).toHaveLength(200)
  })
})

const agent = (name: string, o: Partial<Agent> = {}) =>
  ({ id: name, name, description: `${name} d`, mode: 'primary', icon: null, ...o }) as Agent
const project = (name: string) => ({ path: `/p/${name}`, name, icon: null, git: true }) as Project

describe('mentionItems', () => {
  it('lists sidebar agents then projects, dropping subagents, errors and unquotable names', () => {
    const items = mentionItems(
      [agent('a1'), agent('sub', { mode: 'subagent' }), agent('bad', { error: 'x' }), agent('q"q')],
      [project('proj'), project('My repo')],
    )
    expect(items.map((i) => i.label)).toEqual(['@a1', '@proj', '@"My repo"'])
    expect(items[0]).toMatchObject({ kind: 'mention', name: 'a1', description: 'a1 d' })
    expect(items[1]!.description).toBe('/p/proj')
  })
})
