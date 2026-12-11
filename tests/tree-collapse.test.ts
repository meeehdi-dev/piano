import { describe, expect, it } from 'vitest'
import { chatKeys, toggleKey } from '../app/utils/treeCollapse'

describe('toggleKey', () => {
  it('adds and removes', () => {
    expect(toggleKey([], 'a')).toEqual(['a'])
    expect(toggleKey(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('chatKeys', () => {
  const projects = [{ id: 'p1', repos: [{ path: '/r' }] }, { id: 'p2', repos: [] }]
  it('agent chat', () => expect(chatKeys({ agent: 'x' }, projects)).toEqual(['agent:x']))
  it('project chat', () => expect(chatKeys({ project: 'p2' }, projects)).toEqual(['project:p2']))
  it('repo chat includes its repos branch', () => expect(chatKeys({ repo: '/r' }, projects)).toEqual(['repo:/r', 'repos:p1']))
  it('no place', () => expect(chatKeys({}, projects)).toEqual([]))
})
