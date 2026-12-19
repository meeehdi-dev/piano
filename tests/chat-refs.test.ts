import { describe, expect, it } from 'vitest'
import { chatIdOf, chatToken, findChatRefs, splitFrom } from '../shared/utils/chatRefs'

const prefix = (id: string, title = 'My "chat"', place = 'proj/main') =>
  `[from <#chat:${id}> "${title}" in ${place} (an agent, not the owner); reply with send_chat chat="${id}"]`

describe('chatRefs', () => {
  it('finds tokens in text, bold and code', () => {
    const t = 'see <#chat:a1> and **<#chat:b.2>** or `<#chat:c-3>`'
    expect(findChatRefs(t).map((r) => r.id)).toEqual(['a1', 'b.2', 'c-3'])
    const r = findChatRefs(t)[0]!
    expect(t.slice(r.start, r.end)).toBe(chatToken('a1'))
  })
  it('caps at 200', () => {
    expect(findChatRefs('<#chat:x>'.repeat(300))).toHaveLength(200)
  })
  it('ignores bad ids', () => {
    expect(findChatRefs('<#chat:> <#chat:-a> <#chat:a b> <#chat:a/b>')).toEqual([])
    expect(findChatRefs(`<#chat:${'a'.repeat(101)}>`)).toEqual([])
  })
  it('chatIdOf takes bare ids and tokens', () => {
    expect(chatIdOf(' abc ')).toBe('abc')
    expect(chatIdOf(' <#chat:abc> ')).toBe('abc')
    expect(chatIdOf('../x')).toBeUndefined()
    expect(chatIdOf('<#chat:../x>')).toBeUndefined()
    expect(chatIdOf('')).toBeUndefined()
  })
  it('splits the new prefix', () => {
    expect(splitFrom(`${prefix('c1')}\n\nhello\nworld`)).toEqual({
      from: { id: 'c1', place: 'proj/main' },
      text: 'hello\nworld',
    })
  })
  it('does not split another bracket prefix, a mismatched id, or no blank line', () => {
    const other = '[from chat "T" in p (an agent, not the owner); reply with send_chat chat="c1"]\n\nhi'
    expect(splitFrom(other)).toEqual({ text: other })
    const bad = `${prefix('c1').replace('chat="c1"', 'chat="c2"')}\n\nhi`
    expect(splitFrom(bad)).toEqual({ text: bad })
    const nb = `${prefix('c1')}\nhi`
    expect(splitFrom(nb)).toEqual({ text: nb })
  })
  it('leaves plain text unchanged', () => {
    expect(splitFrom('hello')).toEqual({ text: 'hello' })
  })
})
