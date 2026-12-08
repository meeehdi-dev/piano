import { describe, expect, it } from 'vitest'
import { subagentView } from '../server/utils/subagent'

const asst = (...content: any[]) => ({ role: 'assistant', content })
const res = (o: Record<string, unknown> = {}) => ({ agent: 'scout', agentSource: 'user', task: 't', status: 'completed', messages: [], ...o })
const usage = { turns: 2, input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.5, contextTokens: 9 }

describe('subagentView', () => {
  it('single / chain / parallel', () => {
    const one = subagentView('subagent', { mode: 'single', results: [res({ usage, model: 'm' })] })!
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ agent: 'scout', source: 'user', status: 'completed', task: 't', items: [], skipped: 0, usage, model: 'm' })
    const chain = subagentView('subagent', { mode: 'chain', results: [res({ step: 1 }), res({ step: 2, status: 'failed', errorMessage: 'x' })] })!
    expect(chain.map((r) => r.step)).toEqual([1, 2])
    expect(chain[1]).toMatchObject({ status: 'failed', error: 'x' })
    expect(subagentView('subagent', { mode: 'parallel', results: [res({ status: 'running' }), res({ status: 'pending' }), res({ status: 'aborted' })] })!.map((r) => r.status)).toEqual(['running', 'pending', 'aborted'])
  })
  it('keeps the last 10 items and counts the rest', () => {
    const parts = Array.from({ length: 13 }, (_, i) => ({ type: 'text', text: `t${i}` }))
    const [v] = subagentView('subagent', { results: [res({ messages: [asst(...parts.slice(0, 5)), asst(...parts.slice(5))] })] })!
    expect(v!.items).toHaveLength(10)
    expect(v!.skipped).toBe(3)
    expect(v!.items[0]).toEqual({ type: 'text', text: 't3' })
  })
  it('text: 3 lines, 300 chars; task 200', () => {
    const [v] = subagentView('subagent', { results: [res({ task: 'x'.repeat(500), messages: [asst({ type: 'text', text: 'a\nb\nc\nd' }, { type: 'text', text: 'y'.repeat(400) })] })] })!
    expect(v!.task).toHaveLength(200)
    expect(v!.items[0]).toEqual({ type: 'text', text: 'a\nb\nc' })
    expect((v!.items[1] as any).text).toHaveLength(300)
  })
  it('toolCall → name + arg (cut to 120)', () => {
    const [v] = subagentView('subagent', { results: [res({ messages: [{ role: 'user', content: 'x' }, asst({ type: 'toolCall', name: 'bash', arguments: { command: 'z'.repeat(200) } }, { type: 'toolCall', name: 'read', arguments: { path: '/a' } })] })] })!
    expect(v!.items).toEqual([{ type: 'tool', name: 'bash', arg: 'z'.repeat(120) }, { type: 'tool', name: 'read', arg: '/a' }])
  })
  it('undefined for other tools and malformed details', () => {
    expect(subagentView('bash', { results: [res()] })).toBeUndefined()
    for (const d of [null, undefined, 'x', {}, { results: 'no' }]) expect(subagentView('subagent', d)).toBeUndefined()
  })
  it('skips non-objects, coerces fields, never leaks messages', () => {
    const v = subagentView('subagent', { results: [null, 3, res({ agent: 5, status: 'weird', task: null, messages: [asst({ type: 'text', text: 'hi' })] })] })!
    expect(v).toHaveLength(1)
    expect(v[0]).toMatchObject({ agent: '', status: 'running', task: '' })
    expect(JSON.stringify(v)).not.toContain('"messages"')
  })
})
