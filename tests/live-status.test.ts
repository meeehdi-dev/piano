import { expect, it } from 'vitest'
import type { ChatStatus } from '../shared/types/chat'
import { withMarks } from '../app/utils/liveStatus'

const row = (status: ChatStatus) => ({ id: 'a', status }) as never
const st = (c: unknown) => (c as { status: ChatStatus }).status

it('blocked mark beats stale running and idle', () => {
  for (const s of ['running', 'idle'] as const)
    expect(st(withMarks(row(s), 10, { status: 'blocked', at: 11 }))).toBe('blocked')
})
it('running mark beats stale blocked and done', () => {
  for (const s of ['blocked', 'done'] as const)
    expect(st(withMarks(row(s), 10, { status: 'running', at: 10 }))).toBe('running')
})
it('mark older than the poll keeps the polled status', () =>
  expect(st(withMarks(row('idle'), 10, { status: 'blocked', at: 9 }))).toBe('idle'))
it('seen after the poll turns done into idle', () => expect(st(withMarks(row('done'), 10, undefined, 10))).toBe('idle'))
it('seen before the poll keeps done', () => expect(st(withMarks(row('done'), 10, undefined, 9))).toBe('done'))

it('a terminal mark made after the poll started beats the polled flag', () => {
  const on = { id: 'a', status: 'idle', terminal: true } as never
  expect(withMarks(row('idle'), 10, undefined, 0, { running: true, at: 11 }).terminal).toBe(true)
  expect(withMarks(on, 10, undefined, 0, { running: false, at: 10 }).terminal).toBeUndefined()
  expect(withMarks(on, 10, undefined, 0, { running: false, at: 9 }).terminal).toBe(true)
})
