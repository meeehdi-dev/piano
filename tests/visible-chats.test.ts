import { describe, expect, it } from 'vitest'
import { visibleChats } from '../app/utils/visibleChats'
import type { ChatSummary } from '../shared/types/chat'

const c = (id: string, active?: true) => ({ id, active }) as ChatSummary
const list = [c('a', true), c('b'), c('c', true), c('d')]

describe('visibleChats', () => {
  it('shows only active chats', () => {
    expect(visibleChats(list).shown.map((x) => x.id)).toEqual(['a', 'c'])
  })
  it('adds an inactive open chat once, in server order', () => {
    expect(visibleChats(list, 'b').shown.map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(visibleChats(list, 'a').shown.map((x) => x.id)).toEqual(['a', 'c'])
  })
})
