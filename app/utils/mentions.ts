import type { Agent } from '../../shared/types/agent'
import type { Project } from '../../shared/types/project'

import { isSidebarAgent } from '../../shared/types/agent'

/** Classes of a known mention, in the composer and the transcript. */
export const mentionClass = 'rounded bg-primary/10 px-1 py-0.5 font-semibold text-primary'

const BARE = /^[\w-]+(?:\.[\w-]+)*$/

/** `@name`, or `@"name"` when the name needs quoting (pi's rule). */
export const mentionToken = (name: string) => (BARE.test(name) ? `@${name}` : `@"${name}"`)

/** `@name` / `@"name"` at the start, after whitespace or `(`; not followed by a path or name character. */
const RE = /(^|[\s(])@(?:"([^"\n]+)"|([\w-]+(?:\.[\w-]+)*))(?![\w/-]|\.[\w/-])/g

/** Ranges of the mentions in `text` whose name `isKnown` (at most 200). */
export function mentionRanges(text: string, isKnown: (name: string) => boolean): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (const m of text.matchAll(RE)) {
    const name = m[2] ?? m[3]!
    if (!isKnown(name)) continue
    const from = m.index + m[1]!.length
    out.push({ from, to: m.index + m[0].length })
    if (out.length >= 200) break
  }
  return out
}

export interface MentionItem {
  kind: 'mention'
  name: string
  label: string
  description: string
  icon: string
}

/** Menu items: sidebar agents, then projects. Names that can't be written as a token are skipped. */
export const mentionItems = (agents: Agent[], projects: Project[]): MentionItem[] =>
  [
    ...agents
      .filter(isSidebarAgent)
      .map((a) => ({ name: a.name, description: a.description, icon: `i-lucide-${a.icon ?? 'bot'}` })),
    ...projects.map((p) => ({
      name: p.name,
      description: p.path,
      icon: `i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`,
    })),
  ]
    .filter((i) => !/["\n]/.test(i.name))
    .map((i) => ({ kind: 'mention', label: mentionToken(i.name), ...i }))
