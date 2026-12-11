import { expect, it } from 'vitest'
import { newChatPath } from '../app/utils/chatPath'

it('repo chat -> cwd', () => expect(newChatPath({ repo: '/a b/repo' })).toBe('/?cwd=%2Fa%20b%2Frepo'))
it('worktree chat -> main repo', () => expect(newChatPath({ repo: '/code/r', project: undefined })).toBe('/?cwd=%2Fcode%2Fr'))
it('project chat -> project', () => expect(newChatPath({ project: 'p&1' })).toBe('/?project=p%261'))
it('bucket -> /', () => expect(newChatPath({})).toBe('/'))
it('agent chat -> agent', () => expect(newChatPath({ agent: 'general' })).toBe('/?agent=general'))
