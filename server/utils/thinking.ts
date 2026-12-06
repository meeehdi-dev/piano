/** Thinking levels a model offers (models.md "Map thinking levels"). Pure; no pi import. */
const BASE = ['off', 'minimal', 'low', 'medium', 'high'] as const
const OPT_IN = ['xhigh', 'max'] as const

export interface ThinkingModel {
  reasoning?: boolean
  /** `null` hides a level; a string maps it to a provider value. Absent keys = provider default. */
  thinkingLevelMap?: Record<string, string | null | undefined> | null
}

/** `['off']` without reasoning; else off..high minus levels mapped to null, plus xhigh/max only when mapped to a string. */
export const thinkingLevels = (model: ThinkingModel): string[] => {
  if (!model.reasoning) return ['off']
  const map = model.thinkingLevelMap ?? {}
  return [
    ...BASE.filter((l) => map[l] !== null),
    ...OPT_IN.filter((l) => typeof map[l] === 'string'),
  ]
}
