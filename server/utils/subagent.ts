import type { SubagentView } from '../../shared/types/chat'
import { toolLabel } from '../../shared/utils/toolLabel'

const KEEP = 10 // pi's COLLAPSED_ITEM_COUNT
const STATUS = new Set(['pending', 'running', 'completed', 'failed', 'aborted'])
const s = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const CAP = 2000
const cap = (t: string) => (t.length > CAP ? `${t.slice(0, CAP)}\n\n[Truncated to ${CAP} chars]` : t)
const resultText = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c
          .filter((b) => b?.type === 'text')
          .map((b) => String(b.text ?? ''))
          .join('')
      : ''
const clip = (t: string) => t.split('\n').slice(0, 3).join('\n').slice(0, 300)
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Compact view of the `subagent` tool's details (never the raw messages). */
export const subagentView = (toolName: string, details: unknown, parentId: string): SubagentView[] | undefined => {
  if (toolName !== 'subagent' || !isObj(details) || !Array.isArray(details.results)) return undefined
  return details.results.filter(isObj).map((r, agentIndex): SubagentView => {
    const all: SubagentView['items'] = []
    const msgs: any[] = Array.isArray(r.messages) ? r.messages : []
    const results = new Map<string, Record<string, any>>()
    for (const m of msgs)
      if (isObj(m) && m.role === 'toolResult' && typeof m.toolCallId === 'string') results.set(m.toolCallId, m)
    let itemIndex = 0
    for (const m of msgs) {
      if (!isObj(m) || m.role !== 'assistant' || !Array.isArray(m.content)) continue
      for (const p of m.content) {
        if (!isObj(p)) continue
        if (p.type === 'text' && typeof p.text === 'string') all.push({ type: 'text', text: clip(p.text) })
        else if (p.type === 'thinking' && typeof p.thinking === 'string' && p.thinking.trim() && p.redacted !== true)
          all.push({ type: 'thinking', text: clip(p.thinking.trim()) })
        else if (p.type === 'toolCall') {
          const res = typeof p.id === 'string' ? results.get(p.id) : undefined
          const out = res && cap(resultText(res.content))
          // shortcut: child args/results capped at 2000 chars, raise if the modal needs more
          all.push({
            type: 'tool',
            id: `${parentId}/${agentIndex}/${p.id ?? itemIndex}`,
            name: s(p.name),
            args:
              JSON.stringify(p.arguments ?? null).length <= CAP ? p.arguments : toolLabel(p.arguments).slice(0, 200),
            ...(res ? { result: out, isError: res.isError === true } : {}),
          })
        }
        itemIndex++
      }
    }
    // Only the latest thinking block is kept; earlier ones would crowd out tools.
    const lastThink = all.findLastIndex((it) => it.type === 'thinking')
    const kept = all.filter((it, i) => it.type !== 'thinking' || i === lastThink)
    const u = r.usage
    const error = s(r.errorMessage)
    return {
      agent: s(r.agent),
      source: s(r.agentSource, 'unknown'),
      status: STATUS.has(r.status) ? r.status : 'running',
      ...(typeof r.step === 'number' ? { step: r.step } : {}),
      task: s(r.task),
      ...(error ? { error } : {}),
      items: kept.slice(-KEEP),
      skipped: Math.max(0, kept.length - KEEP),
      ...(isObj(u)
        ? {
            usage: {
              turns: n(u.turns),
              input: n(u.input),
              output: n(u.output),
              cacheRead: n(u.cacheRead),
              cacheWrite: n(u.cacheWrite),
              cost: n(u.cost),
              contextTokens: n(u.contextTokens),
            },
          }
        : {}),
      ...(typeof r.model === 'string' ? { model: r.model } : {}),
    }
  })
}
