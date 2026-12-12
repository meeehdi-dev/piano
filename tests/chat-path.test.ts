import { expect, it } from 'vitest'
import { newChatPath } from '../app/utils/chatPath'

it('project chat -> project', () => expect(newChatPath({ project: '/a b/p&1' })).toBe('/?project=%2Fa%20b%2Fp%261'))
it('worktree chat -> worktree', () =>
  expect(newChatPath({ project: '/p', cwd: '/w t', branch: 'b' })).toBe('/?worktree=%2Fw%20t'))
it('missing worktree chat -> project', () =>
  expect(newChatPath({ project: '/p', cwd: '/w', branch: 'b', missing: true })).toBe('/?project=%2Fp'))
it('bucket -> /', () => expect(newChatPath({})).toBe('/'))
it('agent chat -> agent', () => expect(newChatPath({ agent: 'general' })).toBe('/?agent=general'))
