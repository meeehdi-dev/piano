import type { ChatDialog } from '../types/chat'

export type Questionnaire = NonNullable<ChatDialog['questionnaire']>
export type Question = Questionnaire['questions'][number]
/** One pick per question (same order): a chosen option, Other text, or free text. `undefined` = unanswered. */
export type Pick = { answer: string; custom: boolean } | undefined

const MAX_Q = 10,
  MAX_ID = 100,
  MAX_MESSAGE = 20000,
  MAX_PROMPT = 2000,
  MAX_OPTS = 20,
  MAX_LABEL = 80,
  MAX_DESC = 500,
  MAX_LEGACY_LABEL = 2000, // string options from older sessions/extensions
  MAX_ANSWER = 4000,
  MAX_NOTE = 4000

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** Validates the `piano:questionnaire` request (JSON string); undefined when invalid. A missing `message` is tolerated. */
export const parseQuestionnaire = (raw: unknown): Questionnaire | undefined => {
  let a: any
  try {
    a = typeof raw === 'string' ? JSON.parse(raw) : undefined
  } catch {
    return
  }
  if (a?.message !== undefined && !str(a.message, MAX_MESSAGE)) return
  const qs = a?.questions
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > MAX_Q) return
  const ids = new Set<string>()
  const out: Question[] = []
  for (const q of qs) {
    if (
      !q ||
      typeof q !== 'object' ||
      !str(q.id, MAX_ID) ||
      !q.id.trim() ||
      ids.has(q.id) ||
      !str(q.prompt, MAX_PROMPT)
    )
      return
    ids.add(q.id)
    const item: Question = { id: q.id, prompt: q.prompt, allowOther: false }
    if (q.options !== undefined) {
      if (!Array.isArray(q.options) || q.options.length > MAX_OPTS) return
      const opts: NonNullable<Question['options']> = []
      let rec = false
      for (const o of q.options) {
        let opt: NonNullable<Question['options']>[number]
        if (typeof o === 'string') {
          if (!str(o, MAX_LEGACY_LABEL)) return
          opt = { label: o }
          if (q.recommended === o && !rec) opt.recommended = true // legacy question-level `recommended`
        } else {
          if (!o || typeof o !== 'object' || !str(o.label, MAX_LABEL)) return
          opt = { label: o.label }
          if (o.description !== undefined) {
            if (!str(o.description, MAX_DESC)) return
            if (o.description) opt.description = o.description
          }
          if (o.recommended === true && !rec) opt.recommended = true
        }
        if (opt.recommended) rec = true
        if (opts.some((x) => x.label === opt.label)) return
        opts.push(opt)
      }
      if (opts.length) {
        item.options = opts
        item.allowOther = q.allowOther !== false
      }
    }
    if (q.placeholder !== undefined) {
      if (!str(q.placeholder, MAX_PROMPT)) return
      item.placeholder = q.placeholder
    }
    out.push(item)
  }
  return a.message ? { message: a.message, questions: out } : { questions: out }
}

export const OTHER = Symbol('other')
export type Sel = string | typeof OTHER | undefined
export type Draft = { step: number; sel: Sel[]; texts: string[]; note: string }

/** Questionnaires with more than this many questions get a stepper (and a Review step). */
export const MAX_SINGLE_PAGE = 3

/** The picks a draft amounts to, in question order. */
export const draftPicks = (qs: Question[], d: Draft): Pick[] =>
  qs.map((q, i) => {
    const s = d.sel[i],
      t = d.texts[i]!.trim()
    if (q.options && s !== OTHER) return typeof s === 'string' ? { answer: s, custom: false } : undefined
    return t ? { answer: t, custom: true } : undefined
  })

/**
 * The answer value piano sends back: `{"answers":[{id,answer,custom}],"note"?,"dismissed"?}`.
 * Normally every question in order; when dismissed only the answered ones.
 */
export const buildAnswers = (qs: Question[], picks: Pick[], o: { note?: string; dismissed?: boolean } = {}): string => {
  const answers = qs.map((q, i) => ({ id: q.id, answer: picks[i]?.answer ?? '', custom: picks[i]?.custom ?? false }))
  const note = o.note?.trim()
  return JSON.stringify({
    answers: o.dismissed ? answers.filter((_, i) => picks[i]) : answers,
    ...(note ? { note } : {}),
    ...(o.dismissed ? { dismissed: true } : {}),
  })
}

/** Dialog reply for closing the card: partial answers and note when there are any, else a plain cancel. */
export const dismissBody = (qs: Question[], d: Draft | undefined): { value: string } | { cancelled: true } => {
  const picks = d ? draftPicks(qs, d) : []
  return d && (picks.some(Boolean) || d.note.trim())
    ? { value: buildAnswers(qs, picks, { note: d.note, dismissed: true }) }
    : { cancelled: true }
}

/** JSON for a draft: unset → null, Other → `{other:true}`, option → its label. */
export const encodeDraft = (d: Draft): string =>
  JSON.stringify({
    step: d.step,
    sel: d.sel.map((s) => (s === OTHER ? { other: true } : (s ?? null))),
    texts: d.texts,
    note: d.note,
  })

/** Restores a draft; undefined when junk or it no longer fits `qs`. */
export const decodeDraft = (raw: string, qs: Question[]): Draft | undefined => {
  let a: any
  try {
    a = JSON.parse(raw)
  } catch {
    return
  }
  const n = qs.length
  if (!a || !Array.isArray(a.sel) || !Array.isArray(a.texts) || a.sel.length !== n || a.texts.length !== n) return
  if (!Number.isInteger(a.step) || a.step < 0 || a.step > (n > MAX_SINGLE_PAGE ? n : 0)) return
  if (!a.texts.every((t: unknown) => str(t, MAX_ANSWER))) return
  if (a.note !== undefined && !str(a.note, MAX_NOTE)) return
  const sel: Sel[] = []
  for (let i = 0; i < n; i++) {
    const s = a.sel[i],
      q = qs[i]!
    if (s === null) sel.push(undefined)
    else if (typeof s === 'string' && q.options?.some((o) => o.label === s)) sel.push(s)
    else if (s && s.other === true && q.options && q.allowOther) sel.push(OTHER)
    else return
  }
  return { step: a.step, sel, texts: a.texts, note: a.note ?? '' }
}
