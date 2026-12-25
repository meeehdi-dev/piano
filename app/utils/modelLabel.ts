import type { ChatModel, ModelOption } from '#shared/types/chat'

export const shortName = (name: string) =>
  name
    .replace(/^Default \((.*)\)$/, '$1')
    .replace(/^Claude /, '')
    .replace(/ \(Claude Code\)$/, '')

export const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Levels worth showing: none when the model has no reasoning or only 'off'. */
export const selectableLevels = (m?: ModelOption) =>
  m?.reasoning && m.thinkingLevels.some((l) => l !== 'off') ? m.thinkingLevels : []

/** Level to use after switching to `next`: keep, else access default, else lowest above 'off', else 'off'. */
export const levelFor = (next: ModelOption, current?: string, accessDefault?: string | null) => {
  const ok = next.thinkingLevels
  if (current && ok.includes(current)) return current
  if (accessDefault && ok.includes(accessDefault)) return accessDefault
  return ok.find((l) => l !== 'off') ?? (ok.includes('off') ? 'off' : undefined)
}

const LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
/** Parses an agent file's `provider/modelId[:thinking]` (pi's --model syntax). */
export const parseModelRef = (s: string | null | undefined): ChatModel | undefined => {
  const i = s?.indexOf('/') ?? -1
  if (!s || i < 1) return undefined
  const c = s.lastIndexOf(':'),
    lvl = c > i ? s.slice(c + 1) : ''
  const hasLvl = LEVELS.has(lvl)
  return {
    provider: s.slice(0, i),
    modelId: s.slice(i + 1, hasLvl ? c : undefined),
    ...(hasLvl ? { thinkingLevel: lvl } : {}),
  }
}

export const sameModel = (a: ChatModel, m: ModelOption) => a.provider === m.provider && a.modelId === m.modelId

/** pi's 'default' alias, named like 'Default (Claude Opus 5.5)'. */
export const isPiDefault = (m: ModelOption) => m.name.startsWith('Default (')

const versionOf = (m: ModelOption) => (m.name.match(/\d+(\.\d+)*/)?.[0] ?? '').split('.').filter(Boolean).map(Number)
const cmpVersion = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** Latest version of each family (pi's order) on top; the alias and older versions in `other`. */
export const groupModels = (models: ModelOption[]) => {
  const fam = (m: ModelOption) =>
    `${m.provider}/${shortName(m.name)
      .replace(/\s\d+(\.\d+)*\b/, '')
      .replace(/\s+/g, ' ')
      .trim()}`
  const order = [...new Set(models.filter((m) => !isPiDefault(m)).map(fam))]
  const latest = new Map<string, ModelOption>()
  for (const m of models) {
    if (isPiDefault(m)) continue
    const best = latest.get(fam(m))
    if (!best || cmpVersion(versionOf(m), versionOf(best)) > 0) latest.set(fam(m), m)
  }
  const top = order.map((f) => latest.get(f)!)
  const other = models
    .filter((m) => !top.includes(m))
    .sort(
      (a, b) =>
        Number(isPiDefault(b)) - Number(isPiDefault(a)) ||
        order.indexOf(fam(a)) - order.indexOf(fam(b)) ||
        cmpVersion(versionOf(b), versionOf(a)),
    )
  return { top, other }
}

/** USelectMenu items (`provider/modelId` values): top models, then the others under a label. */
export const modelItems = (models: ModelOption[]) => {
  const item = (m: ModelOption) => ({ label: m.name, value: `${m.provider}/${m.modelId}` })
  const { top, other } = groupModels(models)
  const more = other.length ? [{ type: 'label' as const, label: 'More models', value: '' }, ...other.map(item)] : []
  return [...top.map(item), ...more]
}
