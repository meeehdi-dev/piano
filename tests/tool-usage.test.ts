import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { aggregate, clearToolUsageCache, scanAll, scanText } from '../server/utils/toolUsage'

const src = readFileSync(join(__dirname, 'fixtures/sessions/tools.jsonl'), 'utf8')
const NOW = 1796819075081
const outcomes = (tool: string) =>
  scanText(src)
    .filter((h) => h.tool === tool)
    .map((h) => h.outcome)

describe('scanText', () => {
  it('skips non-tool lines, bad lines and the partial last line', () => {
    const hits = scanText(src)
    expect(hits).toHaveLength(17)
    expect(hits.filter((h) => h.tool === 'bash')).toHaveLength(2)
  })
  it('classifies every outcome', () => {
    expect(outcomes('questionnaire')).toEqual(['answered', 'cancelled', 'error'])
    expect(outcomes('new_chat')).toEqual(['accepted', 'declined', 'aborted', 'list', 'error'])
    expect(outcomes('send_chat')).toEqual(['sent', 'sent', 'list', 'declined', 'aborted', 'error', 'other'])
    expect(outcomes('bash')).toEqual([undefined, undefined])
  })
})

describe('scanText: new_chat no-answer', () => {
  it("classifies 'no answer from piano' as aborted", () => {
    const l = JSON.stringify({
      type: 'message',
      id: 'a',
      parentId: null,
      timestamp: '2026-01-01T00:00:00Z',
      message: {
        role: 'toolResult',
        toolCallId: 'x',
        toolName: 'new_chat',
        content: [{ type: 'text', text: 'no answer from piano' }],
        isError: true,
        timestamp: NOW,
      },
    })
    expect(scanText(l + '\n').map((h) => h.outcome)).toEqual(['aborted'])
  })
})

describe('aggregate', () => {
  const rows = aggregate(scanText(src), NOW)
  it('pins piano tools first, error rate and windows', () => {
    expect(rows.map((r) => r.tool)).toEqual(['new_chat', 'send_chat', 'questionnaire', 'bash'])
    expect(rows[2]).toMatchObject({ all: 3, errorRate: 1 / 3, d7: 3, lastAt: NOW })
    const bash = rows[3]!
    expect([bash.all, bash.d7, bash.d30]).toEqual([2, 0, 1])
  })
  it('windows are local calendar days, today included', () => {
    const now = new Date(2026, 11, 9, 15).getTime()
    const at = (d: number, h = 0) => new Date(2026, 11, d, h).getTime()
    const hit = (t: number) => ({ tool: 'bash', at: t, isError: false })
    const [b] = aggregate([hit(at(3, 0)), hit(at(2, 23)), hit(at(9, 23))], now).filter((r) => r.tool === 'bash')
    expect([b!.d7, b!.d30]).toEqual([2, 3])
  })
  it('lists unseen piano tools at zero', () => {
    expect(aggregate([], NOW).map((r) => [r.tool, r.all])).toEqual([
      ['new_chat', 0],
      ['send_chat', 0],
      ['questionnaire', 0],
    ])
  })
})

describe('scanAll', () => {
  let root = ''
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  it('streams a line over 1 MB, skips bad and unterminated lines, shares concurrent scans', async () => {
    root = mkdtempSync(join(tmpdir(), 'tool-usage-'))
    mkdirSync(join(root, '--x--'))
    const big = JSON.stringify({
      message: {
        role: 'toolResult',
        toolName: 'bash',
        timestamp: NOW,
        content: [{ type: 'text', text: 'x'.repeat(2 << 20) }],
      },
    })
    const small = JSON.stringify({ message: { role: 'toolResult', toolName: 'bash', timestamp: NOW, content: [] } })
    writeFileSync(join(root, '--x--', 's.jsonl'), `${big}\n{bad "role":"toolResult"\n${small}\n${small}`)
    clearToolUsageCache()
    const [a, b] = await Promise.all([scanAll(root, NOW), scanAll(root, NOW)])
    expect(a).toBe(b)
    expect(a.find((r) => r.tool === 'bash')!.all).toBe(2)
  })
  it('marks subagent children and reuses unchanged files', async () => {
    root = mkdtempSync(join(tmpdir(), 'tool-usage-'))
    const top = join(root, '--x--', 's.jsonl')
    mkdirSync(join(root, '--x--', 's'), { recursive: true })
    writeFileSync(top, src)
    writeFileSync(join(root, '--x--', 's', 'call-0.jsonl'), src)
    clearToolUsageCache()
    const a = await scanAll(root, NOW)
    expect(a.find((r) => r.tool === 'questionnaire')).toMatchObject({ all: 6, viaSubagent: 3 })
    // same size+mtime but different content: a cache hit never re-reads it
    const { mtimeMs } = (await import('node:fs')).statSync(top)
    writeFileSync(top, src.replaceAll('"questionnaire"', '"questionnairx"'))
    utimesSync(top, mtimeMs / 1000, mtimeMs / 1000)
    expect((await scanAll(root, NOW)).find((r) => r.tool === 'questionnaire')!.all).toBe(6)
    rmSync(top)
    expect((await scanAll(root, NOW)).find((r) => r.tool === 'questionnaire')!.all).toBe(3)
  })
})
