export type SubagentStep = { agent: string; task: string; mode?: string }

const step = (s: unknown, mode?: string): SubagentStep | undefined => {
  const o = s as { agent?: unknown; task?: unknown } | null
  return o && typeof o.agent === 'string' && typeof o.task === 'string'
    ? { agent: o.agent, task: o.task, mode }
    : undefined
}

/** Subagent args -> display steps; undefined when the shape is unknown. */
export const subagentSteps = (args: unknown): SubagentStep[] | undefined => {
  if (!args || typeof args !== 'object') return
  const a = args as { tasks?: unknown; chain?: unknown }
  const list = (v: unknown, mode: (i: number) => string) => {
    if (!Array.isArray(v) || !v.length) return
    const steps = v.map((s, i) => step(s, mode(i)))
    return steps.every(Boolean) ? (steps as SubagentStep[]) : undefined
  }
  if (a.tasks) return list(a.tasks, () => 'parallel')
  if (a.chain) return list(a.chain, (i) => `chain step ${i + 1}`)
  const one = step(args)
  return one && [one]
}
