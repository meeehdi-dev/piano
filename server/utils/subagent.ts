import type { SubagentView } from '../../shared/types/chat'
import { toolLabel } from '../../shared/utils/toolLabel'

const KEEP = 10 // pi's COLLAPSED_ITEM_COUNT
const STATUS = ['pending', 'running', 'completed', 'failed', 'aborted']
const s = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Compact view of the `subagent` tool's details (never the raw messages). */
export const subagentView = (toolName: string, details: unknown): SubagentView[] | undefined => {
  if (toolName !== 'subagent' || !isObj(details) || !Array.isArray(details.results)) return undefined
  return details.results.filter(isObj).map((r): SubagentView => {
    const all: SubagentView['items'] = []
    for (const m of Array.isArray(r.messages) ? r.messages : []) {
      if (!isObj(m) || m.role !== 'assistant' || !Array.isArray(m.content)) continue
      for (const p of m.content) {
        if (!isObj(p)) continue
        if (p.type === 'text' && typeof p.text === 'string') all.push({ type: 'text', text: p.text.split('\n').slice(0, 3).join('\n').slice(0, 300) })
        else if (p.type === 'toolCall') all.push({ type: 'tool', name: s(p.name), arg: toolLabel(p.arguments).slice(0, 120) })
      }
    }
    const u = r.usage
    const error = s(r.errorMessage)
    return {
      agent: s(r.agent), source: s(r.agentSource, 'unknown'),
      status: STATUS.includes(r.status) ? r.status : 'running',
      ...(typeof r.step === 'number' ? { step: r.step } : {}),
      task: s(r.task).slice(0, 200),
      ...(error ? { error } : {}),
      items: all.slice(-KEEP), skipped: Math.max(0, all.length - KEEP),
      ...(isObj(u) ? { usage: { turns: n(u.turns), input: n(u.input), output: n(u.output), cacheRead: n(u.cacheRead), cacheWrite: n(u.cacheWrite), cost: n(u.cost), contextTokens: n(u.contextTokens) } } : {}),
      ...(typeof r.model === 'string' ? { model: r.model } : {}),
    }
  })
}
