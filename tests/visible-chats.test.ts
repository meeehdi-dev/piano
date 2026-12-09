import { describe, expect, it } from 'vitest'
import { dateGroups, visibleChats } from '../app/utils/visibleChats'
import type { ChatSummary } from '../shared/types/chat'

const c = (id: string, active?: true) => ({ id, active }) as ChatSummary
const list = [c('a', true), c('b'), c('c', true), c('d')]

describe('visibleChats', () => {
  it('shows only active chats', () => {
    expect(visibleChats(list).shown.map(x => x.id)).toEqual(['a', 'c'])
  })
  it('adds an inactive open chat once, in server order', () => {
    expect(visibleChats(list, 'b').shown.map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(visibleChats(list, 'a').shown.map(x => x.id)).toEqual(['a', 'c'])
  })
  it('counts hidden chats', () => {
    expect(visibleChats(list).hidden).toBe(2)
    expect(visibleChats(list, 'b').hidden).toBe(1)
    expect(visibleChats([]).hidden).toBe(0)
  })
})

describe('dateGroups', () => {
  const now = new Date(2026, 5, 15, 12).getTime()
  const day = new Date(2026, 5, 15).getTime()
  const DAY = 86_400_000
  const u = (id: string, updatedAt: number) => ({ id, updatedAt }) as ChatSummary
  const labels = (l: ChatSummary[]) => dateGroups(l, now).map(g => [g.label, g.items.map(x => x.id)])

  it('splits Today / Yesterday at local midnight', () => {
    expect(labels([u('a', day), u('b', day - 1)])).toEqual([['Today', ['a']], ['Yesterday', ['b']]])
  })
  it('handles the Previous 7 days and Older edges', () => {
    expect(labels([u('a', day - DAY), u('b', day - DAY - 1), u('c', day - 7 * DAY), u('d', day - 7 * DAY - 1)]))
      .toEqual([['Yesterday', ['a']], ['Previous 7 days', ['b', 'c']], ['Older', ['d']]])
  })
  it('keeps input order within a group', () => {
    expect(labels([u('b', day + 5), u('a', day + 9)])).toEqual([['Today', ['b', 'a']]])
  })
  it('omits empty groups and handles []', () => {
    expect(labels([u('a', 0)])).toEqual([['Older', ['a']]])
    expect(dateGroups([], now)).toEqual([])
  })
})
