import { describe, expect, it } from 'vitest'
import { mergeLiveTools } from '../app/utils/chatRows'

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
