import { describe, expect, it } from 'vitest'
import { subagentView } from '../server/utils/subagent'

const asst = (...content: any[]) => ({ role: 'assistant', content })
const res = (o: Record<string, unknown> = {}) => ({
  agent: 'scout',
  agentSource: 'user',
  task: 't',
  status: 'completed',
  messages: [],
  ...o,
})
const sv = (d: unknown, name = 'subagent') => subagentView(name, d, 'p1')
const usage = { turns: 2, input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.5, contextTokens: 9 }

describe('subagentView', () => {
  it('passes sessionFile through', () => {
    expect(sv({ results: [res({ sessionFile: '/s/x.jsonl' })] })![0]!.sessionFile).toBe('/s/x.jsonl')
  })

  it('single / chain / parallel', () => {
    const one = sv({ mode: 'single', results: [res({ usage, model: 'm' })] })!
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({
      agent: 'scout',
      source: 'user',
      status: 'completed',
      task: 't',
      items: [],
      usage,
      model: 'm',
    })
    const chain = sv({
      mode: 'chain',
      results: [res({ step: 1 }), res({ step: 2, status: 'failed', errorMessage: 'x' })],
    })!
    expect(chain.map((r) => r.step)).toEqual([1, 2])
    expect(chain[1]).toMatchObject({ status: 'failed', error: 'x' })
    expect(
      sv({
        mode: 'parallel',
        results: [res({ status: 'running' }), res({ status: 'pending' }), res({ status: 'aborted' })],
      })!.map((r) => r.status),
    ).toEqual(['running', 'pending', 'aborted'])
  })
  it('keeps all items in order', () => {
    const parts = Array.from({ length: 13 }, (_, i) => ({ type: 'text', text: `t${i}` }))
    const [v] = sv({ results: [res({ messages: [asst(...parts.slice(0, 5)), asst(...parts.slice(5))] })] })!
    expect(v!.items).toEqual(parts)
  })
  it('text: 3 lines, 300 chars; task in full', () => {
    const [v] = sv({
      results: [
        res({
          task: 'x'.repeat(500),
          messages: [asst({ type: 'text', text: 'a\nb\nc\nd' }, { type: 'text', text: 'y'.repeat(400) })],
        }),
      ],
    })!
    expect(v!.task).toHaveLength(500)
    expect(v!.items[0]).toEqual({ type: 'text', text: 'a\nb\nc' })
    expect((v!.items[1] as any).text).toHaveLength(300)
  })
  it('thinking: capped like text; empty and redacted skipped', () => {
    const [v] = sv({
      results: [
        res({
          messages: [
            asst(
              { type: 'thinking', thinking: 'a\nb\nc\nd' },
              { type: 'thinking', thinking: '  \n ' },
              { type: 'thinking', thinking: 'secret', redacted: true },
            ),
          ],
        }),
      ],
    })!
    expect(v!.items).toEqual([{ type: 'thinking', text: 'a\nb\nc' }])
    const [w] = sv({ results: [res({ messages: [asst({ type: 'thinking', thinking: 'y'.repeat(400) })] })] })!
    expect((w!.items[0] as any).text).toHaveLength(300)
    const [n] = sv({ results: [res({ messages: [asst({ type: 'thinking', thinking: '\n\n\nkeep' })] })] })!
    expect(n!.items).toEqual([{ type: 'thinking', text: 'keep' }])
  })
  it('thinking: all blocks and tools are kept', () => {
    const tools = Array.from({ length: 12 }, (_, i) => ({ type: 'toolCall', id: `c${i}`, name: 'bash', arguments: {} }))
    const th = (t: string) => ({ type: 'thinking', thinking: t })
    const [v] = sv({
      results: [
        res({
          messages: [
            asst(th('one'), ...tools.slice(0, 4)),
            asst(th('two'), ...tools.slice(4, 8)),
            asst(th('three'), ...tools.slice(8)),
          ],
        }),
      ],
    })!
    expect(v!.items.filter((i) => i.type === 'thinking').map((i) => (i as any).text)).toEqual(['one', 'two', 'three'])
    expect(v!.items.filter((i) => i.type === 'tool')).toHaveLength(12)
    expect(v!.items).toHaveLength(15)
  })
  const call = (id: string, name: string, args: unknown) => ({ type: 'toolCall', id, name, arguments: args })
  const tr = (id: string, text: string, isError = false) => ({
    role: 'toolResult',
    toolCallId: id,
    isError,
    content: [{ type: 'text', text }],
  })
  it('toolCall → namespaced id, args, paired result + isError', () => {
    const [v] = sv({
      results: [
        res(),
        res({
          messages: [
            { role: 'user', content: 'x' },
            asst(call('c1', 'bash', { command: 'ls' }), call('c2', 'read', { path: '/a' })),
            tr('c1', 'out'),
            tr('c2', 'nope', true),
          ],
        }),
      ],
    })!.slice(1)
    expect(v!.items).toEqual([
      { type: 'tool', id: 'p1/1/c1', name: 'bash', args: { command: 'ls' }, result: 'out', isError: false },
      { type: 'tool', id: 'p1/1/c2', name: 'read', args: { path: '/a' }, result: 'nope', isError: true },
    ])
  })
  it('unpaired call has no result; missing id falls back to the item index', () => {
    const [v] = sv({
      results: [
        res({ messages: [asst({ type: 'text', text: 'a' }, { type: 'toolCall', name: 'bash', arguments: {} })] }),
      ],
    })!
    expect(v!.items[1]).toEqual({ type: 'tool', id: 'p1/0/1', name: 'bash', args: {} })
  })
  it('caps: big args fall back to the label, long results get a notice line', () => {
    const [v] = sv({
      results: [res({ messages: [asst(call('c', 'bash', { command: 'z'.repeat(3000) })), tr('c', 'r'.repeat(2500))] })],
    })!
    const t = v!.items[0] as any
    expect(t.args).toBe('z'.repeat(200))
    expect(t.result).toBe(`${'r'.repeat(2000)}\n\n[Truncated to 2000 chars]`)
  })
  it('undefined for other tools and malformed details', () => {
    expect(sv({ results: [res()] }, 'bash')).toBeUndefined()
    for (const d of [null, undefined, 'x', {}, { results: 'no' }]) expect(sv(d)).toBeUndefined()
  })
  it('skips non-objects, coerces fields, never leaks messages', () => {
    const v = sv({
      results: [
        null,
        3,
        res({ agent: 5, status: 'weird', task: null, messages: [asst({ type: 'text', text: 'hi' })] }),
      ],
    })!
    expect(v).toHaveLength(1)
    expect(v[0]).toMatchObject({ agent: '', status: 'running', task: '' })
    expect(JSON.stringify(v)).not.toContain('"messages"')
  })
})
