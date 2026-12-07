import type { ChatModel, ModelOption } from '#shared/types/chat'

export const shortName = (name: string) =>
  name.replace(/^Default \((.*)\)$/, '$1').replace(/^Claude /, '').replace(/ \(Claude Code\)$/, '')

export const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Levels worth showing: none when the model has no reasoning or only 'off'. */
export const selectableLevels = (m?: ModelOption) =>
  m?.reasoning && m.thinkingLevels.some(l => l !== 'off') ? m.thinkingLevels : []

/** e.g. 'Opus 5.5 · Medium'; the level is omitted when absent or not selectable. */
export const triggerLabel = (m: ModelOption | undefined, level?: string) =>
  !m ? '' : [shortName(m.name), level && selectableLevels(m).length ? capitalise(level) : ''].filter(Boolean).join(' · ')

/** Level to use after switching to `next`: keep, else access default, else lowest above 'off', else 'off'. */
export const levelFor = (next: ModelOption, current?: string, accessDefault?: string | null) => {
  const ok = next.thinkingLevels
  if (current && ok.includes(current)) return current
  if (accessDefault && ok.includes(accessDefault)) return accessDefault
  return ok.find(l => l !== 'off') ?? (ok.includes('off') ? 'off' : undefined)
}

export const sameModel = (a: ChatModel, m: ModelOption) => a.provider === m.provider && a.modelId === m.modelId

/** pi's 'default' alias, named like 'Default (Claude Opus 5.5)'. */
export const isPiDefault = (m: ModelOption) => /^Default \(/.test(m.name)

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
  const fam = (m: ModelOption) => `${m.provider}/${shortName(m.name).replace(/\s\d+(\.\d+)*\b/, '').replace(/\s+/g, ' ').trim()}`
  const order = [...new Set(models.filter(m => !isPiDefault(m)).map(fam))]
  const latest = new Map<string, ModelOption>()
  for (const m of models) {
    if (isPiDefault(m)) continue
    const best = latest.get(fam(m))
    if (!best || cmpVersion(versionOf(m), versionOf(best)) > 0) latest.set(fam(m), m)
  }
  const top = order.map(f => latest.get(f)!)
  const other = models.filter(m => !top.includes(m)).sort((a, b) =>
    Number(isPiDefault(b)) - Number(isPiDefault(a))
    || order.indexOf(fam(a)) - order.indexOf(fam(b))
    || cmpVersion(versionOf(b), versionOf(a)))
  return { top, other }
}
