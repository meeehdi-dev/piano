import { splitAttachments } from '../../shared/utils/attachments'
import { splitFrom } from '../../shared/utils/chatRefs'
import type { ChatMessage, ChatPart } from '#shared/types/chat'

type Tool = Extract<ChatPart, { type: 'tool' }>

/** A tool call can be in a persisted message and in live state at once. Persisted tool parts
 *  with a live copy are replaced by it (it gets the result first); `rest` = live tools in no message. */
export const mergeLiveTools = <M extends Pick<ChatMessage, 'parts'>>(messages: M[], liveTools: Tool[] = []) => {
  const byId = new Map(liveTools.map((t) => [t.id, t]))
  const seen = new Set<string>()
  const merged = messages.map((m) => ({
    ...m,
    parts: m.parts.map((p) => {
      if (p.type !== 'tool' || !byId.has(p.id)) return p
      seen.add(p.id)
      return byId.get(p.id)!
    }),
  }))
  return { messages: merged, rest: liveTools.filter((t) => !seen.has(t.id)) }
}

/** A `questionnaire` call's `message` shows as reply text before the call. `formRows`: calls an open form
 *  may stand in for; those without a result are hidden. */
export const questionnaireReply = (parts: ChatMessage['parts'], formRows?: Set<string>): ChatMessage['parts'] =>
  parts.flatMap((p): ChatMessage['parts'] => {
    if (p.type !== 'tool' || p.name !== 'questionnaire') return [p]
    const row = p.result === undefined && formRows?.has(p.id) ? [] : [p]
    const message = (p.args as { message?: unknown } | null | undefined)?.message
    if (typeof message !== 'string' || !message.trim()) return row
    // A failed call is usually sent again; an aborted one is not.
    if (p.isError && p.result !== 'Aborted') return row
    if (parts.some((x) => x.type === 'text' && x.text.includes(message.trim()))) return row
    return [{ type: 'text', text: message }, ...row]
  })

/** Neighbours of `id` in `ids`; both undefined if `id` is gone. */
export const toolNeighbors = (ids: string[], id?: string) => {
  const i = id === undefined ? -1 : ids.indexOf(id)
  return i < 0 ? {} : { prev: ids[i - 1], next: ids[i + 1] }
}

/** What a user bubble shows: `[from …]` header split off; attachment paths stay inline (rendered as badges). */
export const userView = splitFrom

/** Copyable text of a row, as displayed: user text stripped, assistant text as raw markdown. */
export const messageText = (r: { role: string; parts: ChatMessage['parts'] }) =>
  r.parts
    .flatMap((p) =>
      p.type !== 'text' ? [] : [r.role === 'user' ? splitAttachments(userView(p.text).text).text : p.text],
    )
    .filter(Boolean)
    .join('\n\n')
