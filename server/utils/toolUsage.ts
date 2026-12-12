import { createReadStream } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { join, relative, sep } from 'node:path'
import { PIANO_TOOLS, windowStart } from '../../shared/utils/features'

// Counts tool calls in pi session files (toolResult messages only). Read-only; streams each file, never holds a whole one.

export interface ToolHit {
  tool: string
  at: number
  isError: boolean
  outcome?: string
  viaSubagent?: boolean
}
export interface ToolStats {
  tool: string
  d7: number
  d30: number
  all: number
  errorRate: number
  lastAt: number | null
  viaSubagent: number
  outcomes: Record<string, number>
}

const text = (m: any): string =>
  (Array.isArray(m.content) ? m.content : []).map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('\n')

/** Result strings come from pi-ext/piano.ts and pi's own "Tool … not found"; keep in sync. */
function classify(tool: string, isError: boolean, details: any, t: string): string | undefined {
  if (tool === 'questionnaire') return details?.cancelled === true ? 'cancelled' : isError ? 'error' : 'answered'
  if (tool === 'new_chat') {
    if (isError)
      return t === 'aborted' || t === 'no answer from piano'
        ? 'aborted'
        : t === 'declined by the owner'
          ? 'declined'
          : 'error'
    return t.startsWith('Started chat')
      ? 'accepted'
      : t.startsWith('Targets:') || t === 'No targets available'
        ? 'list'
        : 'other'
  }
  if (tool === 'send_chat') {
    if (isError)
      return t === 'aborted' || t === 'no answer from piano'
        ? 'aborted'
        : t === 'declined by the owner'
          ? 'declined'
          : 'error'
    return t.startsWith('Sent to') ? 'sent' : t.startsWith('- <#chat:') || t === 'No chats available' ? 'list' : 'other'
  }
}

/** The hit in one complete line, or null (not a tool result, bad JSON). */
function lineHit(line: string): ToolHit | null {
  if (!line.includes('"role":"toolResult"')) return null
  let m: any
  try {
    m = JSON.parse(line)?.message
  } catch {
    return null
  }
  if (m?.role !== 'toolResult' || typeof m.toolName !== 'string') return null
  const isError = m.isError === true
  const outcome = classify(m.toolName, isError, m.details, text(m).trim())
  const at = Number(m.timestamp)
  return { tool: m.toolName, at: Number.isFinite(at) ? at : 0, isError, ...(outcome ? { outcome } : {}) }
}

/** Hits in `src`; bad lines and an unterminated last line are skipped. */
export function scanText(src: string): ToolHit[] {
  const lines = src.split('\n')
  lines.pop() // after the last LF: empty, or a partial line
  return lines.flatMap((l) => lineHit(l) ?? [])
}

/** Streams a file line by line (no whole-file or whole-chunk buffers); an unterminated last line is skipped, as scanText. */
async function scanFile(file: string): Promise<ToolHit[]> {
  const { size } = await stat(file)
  if (!size) return []
  const fh = await open(file, 'r')
  const last = Buffer.alloc(1)
  await fh.read(last, 0, 1, size - 1).finally(() => fh.close())
  const hits: ToolHit[] = []
  let prev: string | undefined
  const push = (l: string) => {
    const h = lineHit(l)
    if (h) hits.push(h)
  }
  const rl = createInterface({ input: createReadStream(file, { end: size - 1 }), crlfDelay: Infinity })
  for await (const line of rl) {
    if (prev !== undefined) push(prev)
    prev = line
  }
  if (prev !== undefined && last[0] === 0x0a) push(prev)
  return hits
}

async function walk(dir: string, out: string[]): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name)
    if (e.isDirectory()) await walk(p, out)
    else if (e.name.endsWith('.jsonl')) out.push(p)
  }
}

// shortcut: in-memory cache, rescans after restart; cache per-file hits in SQLite if first load is too slow
const cache = new Map<string, { size: number; mtimeMs: number; hits: ToolHit[] }>()
export const clearToolUsageCache = () => cache.clear()

/** Layout: <root>/<cwd-dir>/<session>.jsonl; subagent children sit one folder deeper. */
const isChild = (root: string, file: string) => relative(root, file).split(sep).length > 2

let inflight: Promise<ToolStats[]> | undefined

/** Concurrent callers share one scan (the first caller's `now`). */
export function scanAll(root: string, now: number): Promise<ToolStats[]> {
  return (inflight ??= scan(root, now).finally(() => {
    inflight = undefined
  }))
}

async function scan(root: string, now: number): Promise<ToolStats[]> {
  const files: string[] = []
  await walk(root, files)
  const seen = new Set(files)
  for (const f of cache.keys()) if (!seen.has(f)) cache.delete(f)
  let next = 0
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < files.length) {
        const f = files[next++]!
        try {
          const s = await stat(f)
          const c = cache.get(f)
          if (c && c.size === s.size && c.mtimeMs === s.mtimeMs) continue
          const hits = await scanFile(f)
          if (isChild(root, f)) for (const h of hits) h.viaSubagent = true
          cache.set(f, { size: s.size, mtimeMs: s.mtimeMs, hits })
        } catch {
          cache.delete(f)
        }
      }
    }),
  )
  return aggregate(
    [...cache.values()].flatMap((c) => c.hits),
    now,
  )
}

export function aggregate(hits: ToolHit[], now: number): ToolStats[] {
  const by = new Map<string, ToolStats>()
  const get = (tool: string) => {
    let s = by.get(tool)
    if (!s)
      by.set(tool, (s = { tool, d7: 0, d30: 0, all: 0, errorRate: 0, lastAt: null, viaSubagent: 0, outcomes: {} }))
    return s
  }
  for (const t of PIANO_TOOLS) get(t)
  const from7 = windowStart(new Date(now), 7).getTime(),
    from30 = windowStart(new Date(now), 30).getTime()
  const errors = new Map<string, number>()
  for (const h of hits) {
    const s = get(h.tool)
    s.all++
    if (h.at >= from7) s.d7++
    if (h.at >= from30) s.d30++
    if (h.isError) errors.set(h.tool, (errors.get(h.tool) ?? 0) + 1)
    if (h.viaSubagent) s.viaSubagent++
    if (h.outcome) s.outcomes[h.outcome] = (s.outcomes[h.outcome] ?? 0) + 1
    if (h.at && (s.lastAt === null || h.at > s.lastAt)) s.lastAt = h.at
  }
  for (const s of by.values()) s.errorRate = s.all ? (errors.get(s.tool) ?? 0) / s.all : 0
  const pin = (t: string) => (PIANO_TOOLS as readonly string[]).indexOf(t)
  return [...by.values()].sort((a, b) => {
    const pa = pin(a.tool),
      pb = pin(b.tool)
    return pa >= 0 || pb >= 0 ? (pa < 0 ? 1 : pb < 0 ? -1 : pa - pb) : b.all - a.all
  })
}
