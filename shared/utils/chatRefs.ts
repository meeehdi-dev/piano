export type FoundChat = { id: string; start: number; end: number }

const ID = '[A-Za-z0-9][A-Za-z0-9._-]{0,99}'
const CHAT_REF = new RegExp(`<#chat:(${ID})>`, 'g')
const BARE_ID = new RegExp(`^${ID}$`)
const FROM = new RegExp(
  `^\\[from <#chat:(${ID})> "[^\\n]*" in ([^\\n]*) \\(an agent, not the owner\\); reply with send_chat chat="\\1"\\]\\n\\n`,
)

export const chatToken = (id: string) => `<#chat:${id}>`

/** `<#chat:ID>` tokens in free text (capped at 200). */
export function findChatRefs(text: string): FoundChat[] {
  const out: FoundChat[] = []
  for (const m of text.matchAll(CHAT_REF)) {
    out.push({ id: m[1]!, start: m.index, end: m.index + m[0].length })
    if (out.length >= 200) break
  }
  return out
}

/** A chat id from a bare id or a `<#chat:ID>` token; undefined if invalid. */
export function chatIdOf(s: string): string | undefined {
  const t = s.trim()
  const m = new RegExp(`^<#chat:(${ID})>$`).exec(t)
  if (m) return m[1]
  return BARE_ID.test(t) ? t : undefined
}

/** Splits the agent-message prefix `[from <#chat:ID> "title" in place (an agent, not the owner); reply with send_chat chat="ID"]` off the text. */
export function splitFrom(text: string): { from?: { id: string; place: string }; text: string } {
  const m = FROM.exec(text)
  return m ? { from: { id: m[1]!, place: m[2]! }, text: text.slice(m[0].length) } : { text }
}
