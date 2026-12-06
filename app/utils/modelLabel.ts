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
