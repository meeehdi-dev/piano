import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

it('Pi.layer extension path exists', () => expect(existsSync(join(process.cwd(), 'pi-ext', 'piano.ts'))).toBe(true))

const loadTool = async (name: string, env = '[]') => {
  await load(env)
  const tools: any = {}
  ;(await import('../pi-ext/piano')).default({ registerTool: (t: any) => (tools[t.name] = t) })
  return tools[name]
}
const load = async (env?: string) => {
  if (env === undefined) delete process.env.PIANO_TARGETS
  else process.env.PIANO_TARGETS = env
  vi.resetModules()
  const mod = await import('../pi-ext/piano')
  const tools: any = {}
  mod.default({ registerTool: (t: any) => (tools[t.name] = t) })
  return tools.new_chat
}
const loadSend = async () => {
  await load('[]')
  const tools: any = {}
  ;(await import('../pi-ext/piano')).default({ registerTool: (t: any) => (tools[t.name] = t) })
  return tools.send_chat
}
const run = (tool: any, params: any, input: any, signal?: AbortSignal, hasUI = true) =>
  tool.execute('1', params, signal, undefined, { hasUI, ui: { input } })
const out = (r: any) => r.content[0].text

afterEach(() => delete process.env.PIANO_TARGETS)

describe('new_chat extension', () => {
  it('lists env labels in the description', async () => {
    const t = await load(
      JSON.stringify([
        { id: 'a', label: 'Alpha' },
        { id: 'b', label: 'Beta' },
      ]),
    )
    expect(t.name).toBe('new_chat')
    expect(t.description).toContain('Alpha, Beta')
  })
  it('caps labels', async () => {
    const t = await load(JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, label: `L${i}` }))))
    expect(t.description).toContain('L29')
    expect(t.description).not.toContain('L30,')
  })
  it.each([undefined, 'nope', '{"a":1}'])('registers with bad env %s', async (env) => {
    const t = await load(env)
    expect(t.description).toContain('list_targets')
    expect(t.description).not.toContain('Starter targets')
  })
  it('lists targets', async () => {
    const t = await loadTool('list_targets')
    expect(t.parameters.properties).toEqual({})
    const input = vi.fn().mockResolvedValue(JSON.stringify([{ id: 'x', label: 'General' }]))
    expect(out(await run(t, {}, input))).toContain('General (x)')
    expect(input.mock.calls[0][0]).toBe('piano:targets')
  })
  it('missing target is an error without asking', async () => {
    const t = await load('[]')
    const input = vi.fn()
    const r = await run(t, { prompt: 'p' }, input)
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('target is required; call list_targets to see targets')
    expect(input).not.toHaveBeenCalled()
  })
  it('creates a chat', async () => {
    const t = await load('[]')
    const input = vi.fn().mockResolvedValue('{"id":"c1"}')
    expect(out(await run(t, { target: 'General', prompt: 'hi' }, input))).toBe(
      'Started chat <#chat:c1> in General. It was told your chat id; its replies arrive as messages from send_chat. Use send_chat chat="c1" to talk to it.',
    )
    expect(input.mock.calls[0].slice(0, 2)).toEqual([
      'piano:new_chat',
      JSON.stringify({ target: 'General', prompt: 'hi' }),
    ])
  })
  it('requires a prompt without asking', async () => {
    const t = await load('[]')
    const input = vi.fn()
    const r = await run(t, { target: 'General' }, input)
    expect(r.isError).toBe(true)
    expect(input).not.toHaveBeenCalled()
  })
  it('declined vs aborted', async () => {
    const t = await load('[]')
    const input = vi.fn().mockResolvedValue(undefined)
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input))).toBe('no answer from piano')
    const ac = new AbortController()
    ac.abort()
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input, ac.signal))).toBe('aborted')
  })
  it('reports errors with targets', async () => {
    const t = await load('[]')
    const input = vi
      .fn()
      .mockResolvedValue(JSON.stringify({ error: 'unknown target', targets: [{ label: 'General' }] }))
    const r = await run(t, { target: 'zz', prompt: 'p' }, input)
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('unknown target. Targets: General')
  })
  it('handles garbage response and no UI', async () => {
    const t = await load('[]')
    expect((await run(t, { target: 'g', prompt: 'p' }, vi.fn().mockResolvedValue('x'))).isError).toBe(true)
    const input = vi.fn()
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input, undefined, false))).toContain(
      'only available in piano',
    )
    expect(input).not.toHaveBeenCalled()
  })
})

describe('send_chat extension', () => {
  it('registers both tools with guidelines', async () => {
    const t = await loadSend()
    expect(t.name).toBe('send_chat')
    expect(t.promptGuidelines[0]).toContain('send_chat')
    expect((await load('[]')).description).toContain('send_chat')
  })
  it('lists chats', async () => {
    const l = await loadTool('list_chats')
    const input = vi.fn().mockResolvedValue(
      JSON.stringify([
        { id: 'a', title: 'One', place: 'General', status: 'idle', active: true, updatedAt: 1 },
        { id: 'b', title: 'Two', place: 'repo', status: 'done', active: false, updatedAt: 2 },
      ]),
    )
    expect(out(await run(l, {}, input))).toBe(
      '- <#chat:a> "One" in General [idle]\n- <#chat:b> "Two" in repo [done, closed]',
    )
    expect(input.mock.calls[0][0]).toBe('piano:chats')
  })
  it('list_chats sends the target as the placeholder, empty without one', async () => {
    const l = await loadTool('list_chats')
    const input = vi.fn().mockResolvedValue('[]')
    expect(out(await run(l, { target: ' Alpha ' }, input))).toBe('No other chats in Alpha')
    expect(out(await run(l, {}, input))).toBe('No chats available')
    expect(out(await run(l, { target: ' ' }, input))).toBe('No chats available')
    expect(input.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['piano:chats', 'Alpha'],
      ['piano:chats', ''],
      ['piano:chats', ''],
    ])
  })
  it('list_chats shows an unknown target with the target labels', async () => {
    const l = await loadTool('list_chats')
    const input = vi
      .fn()
      .mockResolvedValue(
        JSON.stringify({ error: 'Unknown target: zz', targets: [{ label: 'General' }, { label: 'Alpha' }] }),
      )
    const r = await run(l, { target: 'zz' }, input)
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('Unknown target: zz. Targets: General, Alpha')
  })
  it('missing chat is an error without asking', async () => {
    const t = await loadSend()
    const input = vi.fn()
    const r = await run(t, { text: 'x' }, input)
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('chat is required; call list_chats to see chats')
    expect(input).not.toHaveBeenCalled()
  })
  it('sends', async () => {
    const t = await loadSend()
    const input = vi.fn().mockResolvedValue('{"ok":true}')
    const r = await run(t, { chat: 'a', text: 'hi' }, input)
    expect(r.isError).toBeUndefined()
    expect(out(r)).toBe('Sent to <#chat:a>')
    expect(out(await run(t, { chat: '<#chat:b>', text: 'hi' }, input))).toBe('Sent to <#chat:b>')
    expect(input.mock.calls[0].slice(0, 2)).toEqual(['piano:send_chat', JSON.stringify({ chat: 'a', text: 'hi' })])
  })
  it('reports started and queued', async () => {
    const t = await loadSend()
    const started = vi.fn().mockResolvedValue('{"ok":true,"status":"started","waiting":0}')
    expect(out(await run(t, { chat: 'a', text: 'hi' }, started))).toBe(
      'Sent to <#chat:a>. It was idle and started on it now. Do not resend; its reply arrives as a send_chat message.',
    )
    const queued = vi.fn().mockResolvedValue('{"ok":true,"status":"queued","waiting":2}')
    expect(out(await run(t, { chat: '<#chat:b>', text: 'hi' }, queued))).toBe(
      'Sent to <#chat:b>. It is busy and reads it at its next step (2 of your messages waiting). Do not resend.',
    )
  })
  it('has delivery guidelines', async () => {
    const t = await loadSend()
    expect(t.description).toContain('delivery is immediate')
    expect(t.promptGuidelines).toContain(
      'A send_chat result means the message reached the target. Never send it again because no reply came yet; replies can take minutes.',
    )
    expect(t.promptGuidelines).toContain(
      'Never send status reports (progress, done, acknowledgements) to the chat that started or messaged you, unless it asked for them.',
    )
    expect(t.promptGuidelines).toContain(
      'Do not call send_chat in the same message as questionnaire, subagent or other long tool calls; send it alone first.',
    )
  })
  it('reports errors', async () => {
    const t = await loadSend()
    const r = await run(t, { chat: 'a', text: 'hi' }, vi.fn().mockResolvedValue('{"error":"no such chat"}'))
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('no such chat')
  })
  it('declined vs aborted', async () => {
    const t = await loadSend()
    const input = vi.fn().mockResolvedValue(undefined)
    expect(out(await run(t, { chat: 'a', text: 'hi' }, input))).toBe('declined by the owner')
    const ac = new AbortController()
    ac.abort()
    expect(out(await run(t, { chat: 'a', text: 'hi' }, input, ac.signal))).toBe('aborted')
  })
  it('list_chats: an error answer is an error; no answer is not "declined"', async () => {
    const t = await loadTool('list_chats')
    const r = await run(t, {}, vi.fn().mockResolvedValue('{"error":"unavailable"}'))
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('unavailable')
    const n = await run(t, {}, vi.fn().mockResolvedValue(undefined))
    expect(n.isError).toBe(true)
    expect(out(n)).toBe('no answer from piano')
    const ac = new AbortController()
    ac.abort()
    expect(out(await run(t, {}, vi.fn().mockResolvedValue(undefined), ac.signal))).toBe('aborted')
  })
  it('requires text without asking', async () => {
    const t = await loadSend()
    const input = vi.fn()
    expect((await run(t, { chat: 'a' }, input)).isError).toBe(true)
    expect(input).not.toHaveBeenCalled()
  })
})
