import { Effect } from 'effect'
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Sessions } from '../server/services/Sessions'
import {
  diffViews,
  firstLine,
  pageOf,
  parseSession,
  refreshIndex,
  sessionDirName,
  viewOf,
} from '../server/utils/sessionFile'

const fx = (n: string) => join(__dirname, 'fixtures/sessions', `${n}.jsonl`)
const load = (n: string) => viewOf(parseSession(readFileSync(fx(n), 'utf8')))
const tmp = () => mkdtempSync(join(tmpdir(), 'piano-sess-'))

describe('parse + messages', () => {
  it('maps text/reasoning/tool pairing, ignores unknown + custom entries, reads info', () => {
    const v = load('basic')
    expect(v.messages.map((m) => [m.seq, m.id, m.role])).toEqual([
      [1, 'u1', 'user'],
      [2, 'a1', 'assistant'],
      [3, 'a2', 'assistant'],
    ])
    expect(v.messages[1]!.parts).toEqual([
      { type: 'reasoning', text: 'plan' },
      { type: 'text', text: 'Let me look.' },
      { type: 'tool', id: 'call_1', name: 'bash', args: { command: 'ls' }, result: 'a.txt', isError: false },
    ])
    expect(v.info).toMatchObject({
      id: '11111111-aaaa-4aaa-8aaa-000000000001',
      cwd: '/work/demo',
      name: 'Demo chat',
      title: 'Demo chat',
      model: { provider: 'anthropic', modelId: 'model-a', thinkingLevel: 'medium' },
      createdAt: Date.parse('2026-01-01T10:00:00.000Z'),
      updatedAt: Date.parse('2026-01-01T10:00:05.000Z'),
      lastAssistantAt: Date.parse('2026-01-01T10:00:04.000Z'),
    })
  })

  it('two writers: the last line is the leaf, the other branch is hidden', () => {
    const v = load('two-writers')
    expect(v.path.map((e) => e.id)).toEqual(['u1', 'a1', 'u3', 'a4'])
    expect(v.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'u3', 'a4'])
    expect(v.info!.title).toBe('start')
  })

  it('compaction / branch_summary / displayed custom_message become notes; hidden custom_message dropped', () => {
    const v = load('compaction')
    expect(v.messages.map((m) => m.parts[0])).toEqual([
      { type: 'text', text: 'old question' },
      { type: 'text', text: 'old answer' },
      { type: 'note', text: 'Earlier: greeting.' },
      { type: 'note', text: 'Explored approach A.' },
      { type: 'note', text: 'Shown by extension' },
      { type: 'text', text: 'next' },
    ])
  })

  it('ignores a partial last line and picks it up once complete', () => {
    const base = readFileSync(fx('basic'), 'utf8')
    const partial = base + '{"type":"message","id":"u9","parentId":"s1","timest'
    const i = parseSession(partial)
    expect(i.entries.at(-1)!.id).toBe('s1')
    expect(i.offset).toBe(Buffer.byteLength(base))
    expect(viewOf(i).messages).toHaveLength(3)
  })

  it('assistant provider error carries `error`', () => {
    const line =
      '{"type":"message","id":"e1","parentId":null,"timestamp":"2026-01-01T10:00:00.000Z","message":{"role":"assistant","content":[],"stopReason":"error","errorMessage":"boom"}}\n'
    expect(viewOf(parseSession(line)).messages[0]).toMatchObject({ id: 'e1', error: 'boom', parts: [] })
  })
})

describe('incremental refresh', () => {
  it('appends are parsed incrementally; shrink resets', async () => {
    const f = join(tmp(), 's.jsonl')
    copyFileSync(fx('basic'), f)
    const r1 = await refreshIndex(f)
    expect(viewOf(r1.index).messages).toHaveLength(3)
    expect((await refreshIndex(f, r1.index)).changed).toBe(false)

    appendFileSync(
      f,
      '{"type":"message","id":"u2","parentId":"s1","timestamp":"2026-01-01T10:01:00.000Z","message":{"role":"user","content":"more"}}\n{"type":"mess',
    )
    const r2 = await refreshIndex(f, r1.index)
    expect(r2.changed).toBe(true)
    const v2 = viewOf(r2.index)
    expect(v2.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'a2', 'u2'])
    expect(r2.index.entries.slice(0, r1.index.entries.length)).toEqual(r1.index.entries)
    expect(diffViews(viewOf(r1.index), v2)).toMatchObject({ reset: false })
    expect(diffViews(viewOf(r1.index), v2).changed.map((m) => m.id)).toEqual(['u2'])

    writeFileSync(f, readFileSync(fx('two-writers'), 'utf8').split('\n').slice(0, 3).join('\n') + '\n')
    const r3 = await refreshIndex(f, r2.index)
    expect(r3.shrunk).toBe(true)
    expect(viewOf(r3.index).messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(diffViews(v2, viewOf(r3.index), true).reset).toBe(true)
  })

  it('growth that is really a rewrite resets', async () => {
    const f = join(tmp(), 's.jsonl')
    copyFileSync(fx('basic'), f)
    const r1 = await refreshIndex(f)
    const old = readFileSync(f, 'utf8')
    const rewritten =
      old.replace(/"cwd":"[^"]*"/, '"cwd":"/other"') +
      '{"type":"message","id":"zz","parentId":"a2","timestamp":"2026-01-01T10:01:00.000Z","message":{"role":"user","content":"x"}}\n'
    writeFileSync(f, rewritten)
    const r2 = await refreshIndex(f, r1.index)
    expect(r2.shrunk).toBe(true)
    expect(r2.index.header?.cwd).toBe('/other')
  })

  it('list() reparses only changed files', async () => {
    const root = tmp()
    const cwd = '/x/y'
    const d = join(root, sessionDirName(cwd))
    mkdirSync(d, { recursive: true })
    const f = join(d, 'a_s1.jsonl')
    const hdr = JSON.stringify({ type: 'session', id: 's1', cwd, timestamp: '2026-01-01T10:00:00.000Z' }) + '\n'
    writeFileSync(f, hdr)
    const s = Effect.runSync(
      Effect.gen(function* () {
        return yield* Sessions
      }).pipe(Effect.provide(Sessions.layerWith(root))),
    )
    expect(await Effect.runPromise(s.list(cwd))).toHaveLength(1)
    // Unchanged (size, mtime): served from the cache even though the file is no longer readable.
    chmodSync(f, 0o000)
    try {
      expect(await Effect.runPromise(s.list(cwd))).toHaveLength(1)
    } finally {
      chmodSync(f, 0o644)
    }
  })

  it('a later tool result updates the earlier assistant message; a new leaf branch resets', async () => {
    const lines = readFileSync(fx('basic'), 'utf8').split('\n')
    const before = viewOf(parseSession(lines.slice(0, 7).join('\n') + '\n')) // up to the toolCall
    const after = load('basic')
    expect(before.messages[1]!.parts[2]).not.toHaveProperty('result')
    expect(diffViews(before, after).changed.map((m) => m.id)).toEqual(['a1', 'a2'])

    const two = readFileSync(fx('two-writers'), 'utf8').split('\n')
    const terminalLeaf = viewOf(parseSession(two.slice(0, 4).join('\n') + '\n' + two[5] + '\n')) // ... u2, a3
    expect(diffViews(terminalLeaf, load('two-writers'))).toMatchObject({ reset: true })
  })
})

describe('paging', () => {
  it('pages by seq', () => {
    const m = load('compaction').messages
    const p1 = pageOf(m, undefined, 2)
    expect(p1.messages.map((x) => x.seq)).toEqual([5, 6])
    expect(p1).toMatchObject({ hasMore: true, before: 5 })
    expect(pageOf(m, 5, 10)).toMatchObject({ hasMore: false, before: 1 })
  })
})

describe('Sessions service', () => {
  it('encodes dirs like pi, lists by header cwd, finds by id', async () => {
    expect(sessionDirName('/Users/me/code/x')).toBe('--Users-me-code-x--')
    const root = tmp()
    const dir = join(root, sessionDirName('/work/demo'))
    mkdirSync(dir)
    copyFileSync(fx('basic'), join(dir, '2026-01-01T10-00-00-000Z_11111111-aaaa-4aaa-8aaa-000000000001.jsonl'))
    // same lossy dir, different real cwd (`/work-demo`): excluded
    writeFileSync(join(dir, 'x_other.jsonl'), readFileSync(fx('basic'), 'utf8').replace('"/work/demo"', '"/work-demo"'))
    writeFileSync(join(dir, 'garbage.jsonl'), 'not json\n')

    const out = await Effect.runPromise(
      Effect.gen(function* () {
        const s = yield* Sessions
        const list = yield* s.list('/work/demo')
        const file = yield* s.find('/work/demo', '11111111-aaaa-4aaa-8aaa-000000000001')
        const none = yield* s.list('/nowhere')
        const missing = yield* s.find('/work/demo', 'nope').pipe(Effect.flip)
        const followed = yield* s.follow(file)
        return { list, file, none, missing, followed }
      }).pipe(Effect.provide(Sessions.layerWith(root))),
    )

    expect(out.list.map((i) => i.title)).toEqual(['Demo chat'])
    expect(out.list[0]!.file).toBe(out.file)
    expect(out.none).toEqual([])
    expect(out.missing._tag).toBe('NotFound')
    expect(out.followed.changed).toHaveLength(3)
  })
})

describe('subagent persistence', () => {
  const line = (o: unknown) => JSON.stringify(o)
  const msg = (id: string, parentId: string | null, message: unknown) =>
    line({ type: 'message', id, parentId, timestamp: '2026-01-01T10:00:00.000Z', message })
  it('subagent toolResult details become parts[i].agents with paired children; other tools get none', () => {
    const child = [
      { role: 'assistant', content: [{ type: 'toolCall', id: 'k1', name: 'bash', arguments: { command: 'ls' } }] },
      { role: 'toolResult', toolCallId: 'k1', isError: false, content: [{ type: 'text', text: 'a.txt' }] },
    ]
    const text =
      [
        line({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T10:00:00.000Z', cwd: '/w' }),
        msg('u1', null, { role: 'user', content: 'go' }),
        msg('a1', 'u1', {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 't1', name: 'subagent', arguments: {} },
            { type: 'toolCall', id: 't2', name: 'bash', arguments: {} },
          ],
        }),
        msg('r1', 'a1', {
          role: 'toolResult',
          toolCallId: 't1',
          content: [{ type: 'text', text: 'done' }],
          details: { results: [{ agent: 'scout', status: 'completed', task: 't', messages: child }] },
        }),
        msg('r2', 'r1', {
          role: 'toolResult',
          toolCallId: 't2',
          content: [{ type: 'text', text: 'x' }],
          details: { results: [{ agent: 'scout', messages: child }] },
        }),
      ].join('\n') + '\n'
    const parts = viewOf(parseSession(text)).messages.find((m) => m.id === 'a1')!.parts as any[]
    expect(parts[0].agents[0].items).toEqual([
      { type: 'tool', id: 't1/0/k1', name: 'bash', args: { command: 'ls' }, result: 'a.txt', isError: false },
    ])
    expect(parts[1].agents).toBeUndefined()
  })
})

describe('background subagent result', () => {
  const line = (o: unknown) => JSON.stringify(o)
  const ent = (type: string, id: string, parentId: string | null, rest: object) =>
    line({ type, id, parentId, timestamp: '2026-01-01T10:00:00.000Z', ...rest })
  const child = [
    { role: 'assistant', content: [{ type: 'toolCall', id: 'k1', name: 'bash', arguments: { command: 'ls' } }] },
  ]
  const build = (custom: object[]) => {
    const text =
      [
        line({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T10:00:00.000Z', cwd: '/w' }),
        ent('message', 'u1', null, { message: { role: 'user', content: 'go' } }),
        ent('message', 'a1', 'u1', {
          message: { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'subagent', arguments: {} }] },
        }),
        ent('message', 'r1', 'a1', {
          message: {
            role: 'toolResult',
            toolCallId: 't1',
            content: [{ type: 'text', text: 'Started background job t1 (1 task)' }],
            details: { mode: 'single', results: [], isError: false },
          },
        }),
        ...custom.map((c, i) => ent('custom_message', `c${i}`, i ? `c${i - 1}` : 'r1', c)),
      ].join('\n') + '\n'
    return viewOf(parseSession(text)).messages
  }
  const details = { isError: false, results: [{ agent: 'scout', status: 'completed', task: 't', messages: child }] }
  it('links to the tool card via jobKey', () => {
    const ms = build([
      {
        customType: 'subagent-result',
        display: true,
        content: 'Background subagent job t1 finished\n\nall good',
        details: { ...details, jobKey: 't1' },
      },
    ])
    const tool = ms.find((m) => m.id === 'a1')!.parts[0] as any
    expect(tool.agents[0].items[0].id).toBe('t1/0/k1')
    expect(tool.isError).toBe(false)
    expect(tool.result).toBe('Started background job t1 (1 task)\n\nall good')
    expect(ms.at(-1)!.parts).toEqual([{ type: 'note', text: 'Background job finished ✓', toolId: 't1' }])
  })
  it('isError: card and note show the failure', () => {
    const ms = build([
      {
        customType: 'subagent-result',
        display: true,
        content: 'Background subagent job t1 finished\n\nboom',
        details: { ...details, isError: true, jobKey: 't1' },
      },
    ])
    expect((ms.find((m) => m.id === 'a1')!.parts[0] as any).isError).toBe(true)
    expect(ms.at(-1)!.parts).toEqual([{ type: 'note', text: 'Background job finished ✗', toolId: 't1' }])
  })
  it('falls back to the content first line; unknown keys keep the full-text note', () => {
    const ms = build([
      { customType: 'subagent-result', display: true, content: 'Background subagent job t1 finished\n\nok', details },
      {
        customType: 'subagent-result',
        display: true,
        content: 'Background subagent job bg-1-2 finished\n\nfull',
        details: { ...details, jobKey: 'bg-1-2' },
      },
    ])
    expect(ms.at(-2)!.parts).toEqual([{ type: 'note', text: 'Background job finished ✓', toolId: 't1' }])
    expect(ms.at(-1)!.parts).toEqual([{ type: 'note', text: 'Background subagent job bg-1-2 finished\n\nfull' }])
  })
})

describe('context tokens', () => {
  const L = (o: object) => JSON.stringify(o) + '\n'
  const hdr = L({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T10:00:00.000Z', cwd: '/w' })
  let n = 0
  const a = (parent: string | null, message: object, id = `e${n}`) =>
    L({
      type: 'message',
      id,
      parentId: parent,
      timestamp: `2026-01-01T10:00:${String(++n).padStart(2, '0')}.000Z`,
      message: { role: 'assistant', ...message },
    })
  const info = (text: string) => viewOf(parseSession(hdr + text)).info!

  it('skips aborted/error/zero usage; sums parts when totalTokens is missing', () => {
    n = 0
    const t =
      a(null, { usage: { totalTokens: 500 } }, 'a') +
      a('a', { usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } }, 'b')
    expect(info(t).contextTokens).toBe(10)
    expect(
      info(
        t +
          a('b', { stopReason: 'aborted', usage: { totalTokens: 999 } }, 'c') +
          a('c', { stopReason: 'error', usage: { totalTokens: 999 } }, 'd') +
          a('d', { usage: { totalTokens: 0 } }, 'e'),
      ).contextTokens,
    ).toBe(10)
  })

  it('uses the active branch only', () => {
    n = 0
    const t =
      a(null, { usage: { totalTokens: 100 } }, 'a') +
      a('a', { usage: { totalTokens: 900 } }, 'x') +
      a('a', { usage: { totalTokens: 200 } }, 'b')
    expect(info(t).contextTokens).toBe(200)
  })

  it('compaction without a later reply is null; a reply after it wins', () => {
    n = 0
    const k = L({
      type: 'compaction',
      id: 'k',
      parentId: 'a',
      timestamp: '2026-01-01T10:00:09.000Z',
      summary: 's',
      firstKeptEntryId: 'a',
      tokensBefore: 1,
    })
    const t = a(null, { usage: { totalTokens: 100 } }, 'a') + k
    expect(info(t).contextTokens).toBeNull()
    expect(info(t + a('k', { stopReason: 'error', usage: { totalTokens: 5 } }, 'b')).contextTokens).toBeNull()
    expect(info(t + a('k', { usage: { totalTokens: 42 } }, 'b')).contextTokens).toBe(42)
  })
})

describe('firstLine', () => {
  it('first non-blank line, trimmed, cut at 80', () => {
    expect(firstLine('\n  \n  hello  \nworld')).toBe('hello')
    expect(firstLine('x'.repeat(100))).toHaveLength(80)
    expect(firstLine(' \n ')).toBe('')
  })
})

describe('orphaned subagent calls', () => {
  const line = (o: unknown) => JSON.stringify(o) + '\n'
  const parent = (args: unknown) =>
    line({ type: 'session', id: 's1', cwd: '/w', timestamp: '2026-01-01T10:00:00.000Z' }) +
    line({
      type: 'message',
      id: 'a1',
      parentId: null,
      timestamp: '2026-01-01T10:00:01.000Z',
      message: { role: 'assistant', content: [{ type: 'toolCall', id: 'call/1', name: 'subagent', arguments: args }] },
    })
  const child =
    line({ type: 'session', id: 'c1', cwd: '/w', timestamp: '2026-01-01T10:00:02.000Z' }) +
    line({
      type: 'message',
      id: 'm1',
      parentId: null,
      timestamp: '2026-01-01T10:00:03.000Z',
      message: {
        role: 'assistant',
        stopReason: 'stop',
        content: [
          { type: 'thinking', thinking: 'hmm' },
          { type: 'toolCall', id: 't1', name: 'bash', arguments: { command: 'ls' } },
        ],
      },
    })
  let cached: unknown
  const run = async (file: string) => {
    const s = Effect.runSync(
      Effect.gen(function* () {
        return yield* Sessions
      }).pipe(Effect.provide(Sessions.layerWith(tmp()))),
    )
    const r = await Effect.runPromise(s.read(file))
    cached = viewOf(r.index).messages[0]!.parts[0]
    return r.messages[0]!.parts[0] as Extract<(typeof r.messages)[0]['parts'][0], { type: 'tool' }>
  }

  it('rebuilds agents from the child file, own dir then sibling dir', async () => {
    const d = tmp()
    const f = join(d, 'p.jsonl')
    writeFileSync(f, parent({ agent: 'scout', task: 'look' }))
    mkdirSync(join(d, 'p'))
    writeFileSync(join(d, 'p', 'call_1-0.jsonl'), child)
    const part = await run(f)
    expect(part.result).toBeUndefined()
    expect(cached).not.toHaveProperty('agents') // the cached view is not mutated
    expect(part.agents).toMatchObject([
      {
        agent: 'scout',
        task: 'look',
        status: 'completed',
        items: [{ type: 'thinking', text: 'hmm' }, { name: 'bash' }],
      },
    ])

    const g = join(d, 'forked.jsonl') // child lives in the old parent's dir
    writeFileSync(g, parent({ agent: 'scout', task: 'look' }))
    expect((await run(g)).agents).toHaveLength(1)
  })

  it('uses a resumed session only inside a sibling child dir; no child file leaves the part alone', async () => {
    const d = tmp()
    const out = tmp()
    writeFileSync(join(out, 'x.jsonl'), child)
    mkdirSync(join(d, 'p'))
    writeFileSync(join(d, 'p', 'r.jsonl'), child)
    const bad = join(d, 'bad.jsonl')
    writeFileSync(bad, parent({ agent: 'a', task: 't', session: join(out, 'x.jsonl') }))
    expect((await run(bad)).agents).toBeUndefined()
    const dots = join(d, 'dots.jsonl')
    writeFileSync(join(d, 'x.jsonl'), child)
    writeFileSync(dots, parent({ agent: 'a', task: 't', session: join(d, 'p', '..', 'x.jsonl') }))
    expect((await run(dots)).agents).toBeUndefined()
    const ok = join(d, 'ok.jsonl')
    writeFileSync(ok, parent({ agent: 'a', task: 't', session: join(d, 'p', 'r.jsonl') }))
    expect((await run(ok)).agents).toHaveLength(1)
    const none = join(d, 'none.jsonl')
    writeFileSync(none, parent({ agent: 'a', task: 't' }))
    expect((await run(none)).agents).toBeUndefined()
  })

  it('chain: missing steps are skipped, steps keep their number', async () => {
    const d = tmp()
    const f = join(d, 'p.jsonl')
    const chain = [1, 2, 3].map((n) => ({ agent: `a${n}`, task: `t${n}` }))
    writeFileSync(f, parent({ chain }))
    mkdirSync(join(d, 'p'))
    for (const i of [0, 1]) writeFileSync(join(d, 'p', `call_1-${i}.jsonl`), child)
    expect((await run(f)).agents).toMatchObject([
      { agent: 'a1', step: 1 },
      { agent: 'a2', step: 2 },
    ])
  })
})
