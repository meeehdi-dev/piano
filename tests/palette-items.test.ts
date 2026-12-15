import { expect, it } from 'vitest'
import { paletteItems } from '../app/utils/paletteItems'
import { newChatPath } from '../app/utils/chatPath'

const agents: any[] = [
  { id: 'gen', name: 'General', icon: null, mode: 'primary' },
  { id: 'sub', name: 'Sub', icon: null, mode: 'subagent' },
]
const projects: any[] = [{ path: '/p', name: 'Proj', icon: null, git: true }]
const worktrees: any[] = [
  { cwd: '/w/a b', project: '/p', branch: 'b' },
  { cwd: '/w/gone', project: '/p', branch: 'c', missing: true },
]
const chats: any[] = [
  { id: '1', title: 'A', agent: 'gen', cwd: '/x', active: true },
  { id: '2', title: 'P', project: '/p', cwd: '/p', active: true },
  { id: '3', title: 'W', project: '/p', cwd: '/w/a b', branch: 'b', active: true },
  { id: '5', title: 'Sub', agent: 'sub', cwd: '/y', active: true },
  { id: '6', title: 'Gone', project: '/nope', cwd: '/nope', active: true },
  { id: '4', title: 'Inactive', project: '/p', cwd: '/p' },
]
const r = paletteItems(chats, agents, projects, worktrees)

it('chats: active only, suffix and link', () => {
  expect(r.chats.map((c) => [c.id, c.suffix, c.to])).toEqual([
    ['1', 'General', '/chat/1'],
    ['2', 'Proj', '/chat/2'],
    ['3', 'Proj: a b', '/chat/3'],
  ])
})
it('chats: an inactive open chat is included only with openId', () => {
  expect(r.chats.map((c) => c.id)).not.toContain('4')
  expect(paletteItems(chats, agents, projects, worktrees, '4').chats.map((c) => c.id)).toContain('4')
})
it('new chat: sidebar agents, projects, live worktrees; links match newChatPath', () => {
  expect(r.newChat.map((i) => i.to)).toEqual([
    newChatPath({ agent: 'gen' }),
    newChatPath({ project: '/p', cwd: '/p' }),
    newChatPath({ project: '/p', cwd: '/w/a b', branch: 'b' }),
  ])
})
