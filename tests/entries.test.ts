import type { EntryRecord } from '@earendil-works/pi-durable'
import { describe, expect, it } from 'vitest'
import { chatStatus, cleanTitle, parseChatModel, deriveTitle, makeUpdater, toLive, toMessage, toMessages, validateMessage } from '../server/utils/entries'

const e = (id: number, kind: string, model?: unknown[]) => ({ id, conversationId: 1, kind, model }) as unknown as EntryRecord
const user = (id: number, text: string) => e(id, 'pi.user', [{ role: 'user', content: text, timestamp: 5 }])
const asst = (id: number, content: unknown[], extra = {}) => e(id, 'pi.assistant', [{ role: 'assistant', content, timestamp: 6, stopReason: 'stop', ...extra }])

describe('entry mapping', () => {
  it('maps user, assistant text + thinking; ignores other kinds', () => {
    expect(toMessage(user(1, 'hi'))).toEqual({ id: 1, role: 'user', parts: [{ type: 'text', text: 'hi' }], createdAt: 5 })
    expect(toMessage(asst(2, [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'yo' }]))!.parts).toEqual([
      { type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'yo' },
    ])
    expect(toMessage(e(3, 'pi.tool', [{ role: 'toolResult', content: 'x' }]))).toBeUndefined()
    expect(toMessage(e(4, 'pi.system'))).toBeUndefined()
    expect(toMessages([user(1, 'a'), e(2, 'pi.usage'), asst(3, [{ type: 'text', text: 'b' }])]).map((m) => m.id)).toEqual([1, 3])
  })
  it('surfaces model errors, drops empty answers', () => {
    const m = toMessage(asst(2, [{ type: 'text', text: '' }], { stopReason: 'error', errorMessage: 'boom' }))!
    expect(m).toMatchObject({ role: 'assistant', parts: [], error: 'boom' })
    expect(toMessage(asst(3, [{ type: 'text', text: '' }]))).toBeUndefined()
  })
})

describe('live', () => {
  it('idle / running with partial / error', () => {
    expect(toLive(undefined)).toEqual({ text: '', status: 'idle' })
    const run = { run: { taskId: 1 }, generation: { attempt: 1, message: { content: [{ type: 'thinking', thinking: 't' }, { type: 'text', text: 'par' }] } } }
    expect(toLive(run as never)).toEqual({ text: 'par', thinking: 't', status: 'running' })
    expect(toLive({ runFailure: { reason: 'model_error', detail: 'boom' } } as never)).toEqual({ text: '', status: 'error', error: 'boom' })
    expect(toLive({ runFailure: { reason: 'aborted' } } as never).status).toBe('idle')
  })
})

describe('title + validation', () => {
  it('derives titles', () => {
    expect(deriveTitle()).toBe('New chat')
    expect(deriveTitle('  \n ')).toBe('New chat')
    expect(deriveTitle('a\n b')).toBe('a b')
    expect(deriveTitle('x'.repeat(100))).toHaveLength(60)
  })
  it('validates messages', () => {
    const id = '123e4567-e89b-42d3-a456-426614174000'
    expect(validateMessage('hi', id)).toBeUndefined()
    expect(validateMessage('', id)).toBeTruthy()
    expect(validateMessage('x'.repeat(100_001), id)).toBeTruthy()
    expect(validateMessage('hi', 'nope')).toBeTruthy()
    expect(validateMessage('hi', undefined)).toBeTruthy()
  })
})

describe('since dedupe', () => {
  it('never repeats or skips across views', () => {
    const u = makeUpdater(2)
    const a = u({ entries: [user(3, 'a'), asst(4, [{ type: 'text', text: 'b' }])] })
    expect(a.messages.map((m) => m.id)).toEqual([3, 4])
    expect(a.cursor).toBe(4)
    expect(a.reset).toBeUndefined()
    const b = u({ entries: [user(3, 'a'), asst(4, [{ type: 'text', text: 'b' }]), e(5, 'pi.usage'), user(6, 'c')] })
    expect(b.messages.map((m) => m.id)).toEqual([6])
    expect(b.cursor).toBe(6)
    expect(u({ entries: [] }).messages).toEqual([])
  })
  it('flags a gap when the window starts after since', () => {
    const r = makeUpdater(2)({ entries: [user(10, 'x')], before: 9 })
    expect(r.reset).toBe(true)
    expect(makeUpdater(2)({ entries: [user(3, 'x')], before: 2 }).reset).toBeUndefined()
    expect(makeUpdater()({ entries: [user(3, 'x')], before: 2 }).reset).toBeUndefined()
  })
})

describe('chatStatus / cleanTitle / parseChatModel', () => {
  it('chatStatus', () => {
    expect(chatStatus({})).toBe('idle')
    expect(chatStatus({ run_started_at: 5 })).toBe('running')
    expect(chatStatus({ run_started_at: 5, run_ended_at: 4 })).toBe('running')
    expect(chatStatus({ run_started_at: 5, run_ended_at: 6 })).toBe('done')
    expect(chatStatus({ run_started_at: 5, run_ended_at: 6, seen_at: 6 })).toBe('idle')
    expect(chatStatus({ run_started_at: 7, run_ended_at: 6, seen_at: 9 })).toBe('running')
  })
  it('cleanTitle', () => {
    expect(cleanTitle('"Planning a trip."')).toBe('Planning a trip')
    expect(cleanTitle('Title: Fix  the\n build')).toBe('Fix the build')
    expect(cleanTitle("'Title: \"Nested\"'")).toBe('Nested')
    expect(cleanTitle('one two three four five six seven eight')).toBe('one two three four five six')
    expect(cleanTitle('x'.repeat(100)).length).toBe(60)
    expect(cleanTitle(' "..." ')).toBe('')
    expect(cleanTitle('')).toBe('')
  })
  it('parseChatModel', () => {
    expect(parseChatModel({ provider: 'a', modelId: 'b', thinkingLevel: 'low' })).toEqual({ provider: 'a', modelId: 'b', thinkingLevel: 'low' })
    expect(parseChatModel({ provider: 'a', modelId: 'b' })).toEqual({ provider: 'a', modelId: 'b' })
    for (const bad of [null, 'x', {}, { provider: 'a' }, { provider: 'a', modelId: 'b', thinkingLevel: 3 }]) expect(typeof parseChatModel(bad)).toBe('string')
  })
})
