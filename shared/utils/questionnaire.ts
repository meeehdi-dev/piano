import type { ChatDialog } from '../types/chat'

export type Question = NonNullable<ChatDialog['questionnaire']>[number]
/** One pick per question (same order): a chosen option, Other text, or free text. `undefined` = unanswered. */
export type Pick = { answer: string; custom: boolean } | undefined

const MAX_Q = 20, MAX_ID = 100, MAX_TEXT = 2000, MAX_OPTS = 50

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** Validates the `piano:questionnaire` request (JSON string); undefined when invalid. */
export const parseQuestionnaire = (raw: unknown): Question[] | undefined => {
  let a: any
  try { a = typeof raw === 'string' ? JSON.parse(raw) : undefined } catch { return }
  const qs = a?.questions
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > MAX_Q) return
  const ids = new Set<string>()
  const out: Question[] = []
  for (const q of qs) {
    if (!q || typeof q !== 'object' || !str(q.id, MAX_ID) || !q.id.trim() || ids.has(q.id) || !str(q.prompt, MAX_TEXT)) return
    ids.add(q.id)
    const item: Question = { id: q.id, prompt: q.prompt, allowOther: true }
    if (q.options !== undefined) {
      if (!Array.isArray(q.options) || q.options.length > MAX_OPTS || !q.options.every((o: unknown) => str(o, MAX_TEXT)) || new Set(q.options).size !== q.options.length) return
      if (q.options.length) {
        item.options = q.options
        item.allowOther = q.allowOther !== false
        if (typeof q.recommended === 'string' && q.options.includes(q.recommended)) item.recommended = q.recommended
      } else item.allowOther = false
    } else item.allowOther = false
    if (q.placeholder !== undefined) {
      if (!str(q.placeholder, MAX_TEXT)) return
      item.placeholder = q.placeholder
    }
    out.push(item)
  }
  return out
}

/** The answer value piano sends back: `{"answers":[{id,answer,custom}]}` in question order. */
export const buildAnswers = (qs: Question[], picks: Pick[]): string =>
  JSON.stringify({ answers: qs.map((q, i) => ({ id: q.id, answer: picks[i]?.answer ?? '', custom: picks[i]?.custom ?? false })) })
