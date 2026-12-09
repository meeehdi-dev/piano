import { describe, expect, it } from 'vitest'
import { mergeLiveTools, messageText, toolNeighbors, toolsSinceLastUser } from '../app/utils/chatRows'

const tool = (id: string, result?: string) => ({ type: 'tool' as const, id, name: 'web_search', args: {}, ...(result ? { result } : {}) })

describe('mergeLiveTools', () => {
  it('replaces a persisted tool with its live copy and keeps live-only tools', () => {
    const msgs = [{ parts: [{ type: 'text' as const, text: 'hi' }, tool('a')] }]
    const { messages, rest } = mergeLiveTools(msgs, [tool('a', 'done'), tool('b')])
    expect(messages[0]!.parts).toEqual([{ type: 'text', text: 'hi' }, tool('a', 'done')])
    expect(rest).toEqual([tool('b')])
  })
  it('passes a persisted tool with no live copy through unchanged', () => {
    const msgs = [{ parts: [tool('a', 'saved')] }]
    const { messages, rest } = mergeLiveTools(msgs, [])
    expect(messages[0]!.parts).toEqual([tool('a', 'saved')])
    expect(rest).toEqual([])
  })
})

describe('toolsSinceLastUser', () => {
  const row = (role: 'user' | 'assistant', parts: any[], queued?: boolean) => ({ role, parts, queued })
  const u = (queued?: boolean) => row('user', [{ type: 'text', text: 'x' }], queued)
  it('returns tools after the last user row, in order', () => {
    const rows = [u(), row('assistant', [tool('a')]), u(), row('assistant', [tool('b'), tool('c')]), row('assistant', [tool('d')])]
    expect(toolsSinceLastUser(rows).map(t => t.id)).toEqual(['b', 'c', 'd'])
  })
  it('a queued user row does not reset', () => {
    expect(toolsSinceLastUser([u(), row('assistant', [tool('a')]), u(true)]).map(t => t.id)).toEqual(['a'])
  })
  it('a trailing sent user row empties the list', () => {
    expect(toolsSinceLastUser([u(), row('assistant', [tool('a')]), u()])).toEqual([])
  })
  it('without a user row returns all tools', () => {
    expect(toolsSinceLastUser([row('assistant', [tool('a')]), row('assistant', [tool('b')])]).map(t => t.id)).toEqual(['a', 'b'])
  })
})

describe('toolNeighbors', () => {
  const ids = ['a', 'b', 'c']
  it('middle call has both neighbours', () => expect(toolNeighbors(ids, 'b')).toEqual({ prev: 'a', next: 'c' }))
  it('first has no prev', () => expect(toolNeighbors(ids, 'a').prev).toBeUndefined())
  it('last has no next', () => expect(toolNeighbors(ids, 'c').next).toBeUndefined())
  it('unknown id or undefined returns {}', () => {
    expect(toolNeighbors(ids, 'x')).toEqual({})
    expect(toolNeighbors(ids)).toEqual({})
  })
  it('appending gives the old last call a next', () => expect(toolNeighbors([...ids, 'd'], 'c').next).toBe('d'))
})

describe('messageText', () => {
  const U = '0b9f6f0e-1c2d-4e3f-8a4b-5c6d7e8f9a0b'
  const P = `/var/folders/x/T/piano-${U}/shot.png`
  const prefix = '[from <#chat:c1> "T" in proj/main (an agent, not the owner); reply with send_chat chat="c1"]'
  const text = (t: string) => ({ type: 'text' as const, text: t })
  it('strips the from header and attachment paths from user rows', () => {
    expect(messageText({ role: 'user', parts: [text(`${prefix}\n\nhello\n${P}`)] })).toBe('hello')
  })
  it('joins assistant text parts and drops tools', () => {
    expect(messageText({ role: 'assistant', parts: [text('a **b**'), tool('t'), text('c')] })).toBe('a **b**\n\nc')
  })
  it('is empty for an attachment-only user row', () => {
    expect(messageText({ role: 'user', parts: [text(P)] })).toBe('')
  })
})
