import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async (env?: string) => {
  if (env === undefined) delete process.env.PIANO_TARGETS
  else process.env.PIANO_TARGETS = env
  vi.resetModules()
  const mod = await import('../pi-ext/new-chat')
  let tool: any
  mod.default({ registerTool: (t: any) => (tool = t) })
  return tool
}
const run = (tool: any, params: any, input: any, signal?: AbortSignal, hasUI = true) =>
  tool.execute('1', params, signal, undefined, { hasUI, ui: { input } })
const out = (r: any) => r.content[0].text

afterEach(() => delete process.env.PIANO_TARGETS)

describe('new_chat extension', () => {
  it('lists env labels in the description', async () => {
    const t = await load(JSON.stringify([{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }]))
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
    expect(t.description).toContain('list:true')
    expect(t.description).not.toContain('Starter targets')
  })
  it('lists targets', async () => {
    const t = await load('[]')
    const input = vi.fn().mockResolvedValue(JSON.stringify([{ id: 'x', label: 'General' }]))
    expect(out(await run(t, { list: true }, input))).toContain('General (x)')
    expect(input.mock.calls[0][0]).toBe('piano:targets')
    await run(t, {}, input)
    expect(input).toHaveBeenCalledTimes(2)
  })
  it('creates a chat', async () => {
    const t = await load('[]')
    const input = vi.fn().mockResolvedValue('{"id":"c1"}')
    expect(out(await run(t, { target: 'General', prompt: 'hi' }, input))).toBe('Started chat c1 in General')
    expect(input.mock.calls[0].slice(0, 2)).toEqual(['piano:new_chat', JSON.stringify({ target: 'General', prompt: 'hi' })])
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
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input))).toBe('declined by the owner')
    const ac = new AbortController()
    ac.abort()
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input, ac.signal))).toBe('aborted')
  })
  it('reports errors with targets', async () => {
    const t = await load('[]')
    const input = vi.fn().mockResolvedValue(JSON.stringify({ error: 'unknown target', targets: [{ label: 'General' }] }))
    const r = await run(t, { target: 'zz', prompt: 'p' }, input)
    expect(r.isError).toBe(true)
    expect(out(r)).toBe('unknown target. Targets: General')
  })
  it('handles garbage response and no UI', async () => {
    const t = await load('[]')
    expect((await run(t, { target: 'g', prompt: 'p' }, vi.fn().mockResolvedValue('x'))).isError).toBe(true)
    const input = vi.fn()
    expect(out(await run(t, { target: 'g', prompt: 'p' }, input, undefined, false))).toContain('only available in piano')
    expect(input).not.toHaveBeenCalled()
  })
})
