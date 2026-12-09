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
  it('agent chat', () => expect(chatKeys({ agent: 'x' }, projects, false)).toEqual(['agent:x']))
  it('project chat', () => expect(chatKeys({ project: 'p2' }, projects, false)).toEqual(['project:p2']))
  it('repo chat includes its repos branch', () => expect(chatKeys({ repo: '/r' }, projects, false)).toEqual(['repo:/r', 'repos:p1']))
  it('bucket chat', () => expect(chatKeys({}, projects, true)).toEqual(['agent:general']))
})
