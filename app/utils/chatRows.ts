import { splitAttachments } from '../../shared/utils/attachments'
import { splitFrom } from '../../shared/utils/chatRefs'
import type { ChatMessage, ChatPart } from '#shared/types/chat'

type Tool = Extract<ChatPart, { type: 'tool' }>

/** A tool call can be in a persisted message and in live state at once. Persisted tool parts
 *  with a live copy are replaced by it (it gets the result first); `rest` = live tools in no message. */
export const mergeLiveTools = <M extends Pick<ChatMessage, 'parts'>>(messages: M[], liveTools: Tool[] = []) => {
  const byId = new Map(liveTools.map(t => [t.id, t]))
  const seen = new Set<string>()
  const merged = messages.map(m => ({
    ...m,
    parts: m.parts.map((p) => {
      if (p.type !== 'tool' || !byId.has(p.id)) return p
      seen.add(p.id)
      return byId.get(p.id)!
    }),
  }))
  return { messages: merged, rest: liveTools.filter(t => !seen.has(t.id)) }
}

/** Tool parts after the last sent user row (queued steer rows don't reset), in order. */
export const toolsSinceLastUser = <R extends { role: string; queued?: boolean; parts: ChatMessage['parts'] }>(rows: R[]): Tool[] => {
  let start = 0
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.role === 'user' && !rows[i]!.queued) { start = i + 1; break }
  return rows.slice(start).flatMap(r => r.parts.filter((p): p is Tool => p.type === 'tool'))
}

/** Neighbours of `id` in `ids`; both undefined if `id` is gone. */
export const toolNeighbors = (ids: string[], id?: string) => {
  const i = id === undefined ? -1 : ids.indexOf(id)
  return i < 0 ? {} : { prev: ids[i - 1], next: ids[i + 1] }
}

/** What a user bubble shows: `[from …]` header and attachment paths split off. */
export const userView = (raw: string) => {
  const { from, text } = splitFrom(raw)
  return { from, ...splitAttachments(text) }
}

/** Copyable text of a row, as displayed: user text stripped, assistant text as raw markdown. */
export const messageText = (r: { role: string; parts: ChatMessage['parts'] }) =>
  r.parts.flatMap(p => p.type !== 'text' ? [] : [r.role === 'user' ? userView(p.text).text : p.text]).filter(Boolean).join('\n\n')
