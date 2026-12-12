import { expect, it } from 'vitest'
import { newChatPath } from '../app/utils/chatPath'

it('project chat -> project', () => expect(newChatPath({ project: '/a b/p&1' })).toBe('/?project=%2Fa%20b%2Fp%261'))
it('bucket -> /', () => expect(newChatPath({})).toBe('/'))
it('agent chat -> agent', () => expect(newChatPath({ agent: 'general' })).toBe('/?agent=general'))
