import { describe, expect, it } from 'vitest'
import { chatKeys, toggleKey } from '../app/utils/treeCollapse'

describe('toggleKey', () => {
  it('adds and removes', () => {
    expect(toggleKey([], 'a')).toEqual(['a'])
    expect(toggleKey(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('chatKeys', () => {
  it('agent chat', () => expect(chatKeys({ agent: 'x' })).toEqual(['agent:x']))
  it('project chat', () => expect(chatKeys({ project: '/p2' })).toEqual(['project:/p2']))
  it('worktree chat', () =>
    expect(chatKeys({ project: '/p', cwd: '/w', branch: 'b' })).toEqual(['project:/p', 'worktree:/w']))
  it('no place', () => expect(chatKeys({})).toEqual([]))
})
