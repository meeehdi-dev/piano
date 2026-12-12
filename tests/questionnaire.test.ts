import { describe, expect, it } from 'vitest'
import {
  buildAnswers,
  decodeDraft,
  dismissBody,
  encodeDraft,
  OTHER,
  parseQuestionnaire,
} from '../shared/utils/questionnaire'

const j = (questions: unknown) => JSON.stringify({ questions })

const qsOf = (questions: unknown) => parseQuestionnaire(j(questions))?.questions

describe('parseQuestionnaire', () => {
  it('accepts option objects; message passes through; allowOther defaults true with options', () => {
    expect(
      parseQuestionnaire(
        JSON.stringify({
          message: '## Hi',
          questions: [
            {
              id: 'a',
              prompt: 'A?',
              options: [
                { label: 'x', description: 'why' },
                { label: 'y', recommended: true },
              ],
            },
            { id: 'b', prompt: 'B?', placeholder: 'p' },
          ],
        }),
      ),
    ).toEqual({
      message: '## Hi',
      questions: [
        {
          id: 'a',
          prompt: 'A?',
          options: [
            { label: 'x', description: 'why' },
            { label: 'y', recommended: true },
          ],
          allowOther: true,
        },
        { id: 'b', prompt: 'B?', allowOther: false, placeholder: 'p' },
      ],
    })
    expect(qsOf([{ id: 'a', prompt: 'A?', options: [{ label: 'x' }], allowOther: false }])![0]!.allowOther).toBe(false)
  })
  it('tolerates a missing message and legacy string options with recommended', () => {
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'A?', options: ['x', 'y'], recommended: 'y' }]))).toEqual({
      questions: [
        { id: 'a', prompt: 'A?', options: [{ label: 'x' }, { label: 'y', recommended: true }], allowOther: true },
      ],
    })
  })
  it('first recommended wins', () => {
    const o = qsOf([
      {
        id: 'a',
        prompt: 'A?',
        options: [
          { label: 'x', recommended: true },
          { label: 'y', recommended: true },
        ],
      },
    ])![0]!.options!
    expect(o.map((x) => x.recommended)).toEqual([true, undefined])
  })
  it('rejects duplicate or empty ids, bad prompt or options, duplicate labels', () => {
    expect(
      qsOf([
        { id: 'a', prompt: 'A' },
        { id: 'a', prompt: 'B' },
      ]),
    ).toBeUndefined()
    expect(qsOf([{ id: ' ', prompt: 'A' }])).toBeUndefined()
    expect(qsOf([{ id: 'a', prompt: 1 }])).toBeUndefined()
    expect(qsOf([{ id: 'a', prompt: 'A', options: [1] }])).toBeUndefined()
    expect(qsOf([{ id: 'a', prompt: 'A', options: [{ label: 'x' }, { label: 'x' }] }])).toBeUndefined()
    expect(qsOf([{ id: 'a', prompt: 'A', options: ['x', 'x'] }])).toBeUndefined()
  })
  it('enforces the limits', () => {
    const opt = (o: object) => qsOf([{ id: 'a', prompt: 'A', options: [o] }])
    expect(opt({ label: 'x'.repeat(80) })).toBeDefined()
    expect(opt({ label: 'x'.repeat(81) })).toBeUndefined()
    expect(opt({ label: 'x', description: 'd'.repeat(500) })).toBeDefined()
    expect(opt({ label: 'x', description: 'd'.repeat(501) })).toBeUndefined()
    const many = (k: number) =>
      qsOf([{ id: 'a', prompt: 'A', options: Array.from({ length: k }, (_, i) => ({ label: `o${i}` })) }])
    expect(many(20)).toBeDefined()
    expect(many(21)).toBeUndefined()
    expect(
      parseQuestionnaire(JSON.stringify({ message: 'm'.repeat(20001), questions: [{ id: 'a', prompt: 'A' }] })),
    ).toBeUndefined()
    expect(parseQuestionnaire(JSON.stringify({ message: 5, questions: [{ id: 'a', prompt: 'A' }] }))).toBeUndefined()
  })
  it('treats empty options as free text', () => {
    const q = qsOf([{ id: 'a', prompt: 'A?', options: [] }])![0]!
    expect(q).not.toHaveProperty('options')
    expect(q.allowOther).toBe(false)
  })
  it('rejects junk, empty and too many', () => {
    for (const v of [
      undefined,
      5,
      'nope',
      '{}',
      j([]),
      j('x'),
      j(Array.from({ length: 11 }, (_, i) => ({ id: `q${i}`, prompt: 'p' }))),
    ])
      expect(parseQuestionnaire(v)).toBeUndefined()
    expect(qsOf(Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, prompt: 'p' })))).toHaveLength(10)
    expect(qsOf([{ id: 'a', prompt: 'x'.repeat(3000) }])).toBeUndefined()
  })
})

describe('buildAnswers', () => {
  const qs = qsOf([
    { id: 'a', prompt: 'A', options: [{ label: 'x' }] },
    { id: 'b', prompt: 'B', options: [{ label: 'x' }] },
    { id: 'c', prompt: 'C' },
    { id: 'd', prompt: 'D' },
  ])!
  const picks = [{ answer: 'x', custom: false }, undefined, undefined, undefined]
  it('adds a trimmed note; omits an empty one', () => {
    expect(JSON.parse(buildAnswers(qs, picks, { note: '  hi\nthere ' })).note).toBe('hi\nthere')
    expect(JSON.parse(buildAnswers(qs, picks, { note: '  ' }))).not.toHaveProperty('note')
  })
  it('dismissed keeps only the answered ones', () => {
    expect(JSON.parse(buildAnswers(qs, picks, { dismissed: true, note: 'n' }))).toEqual({
      answers: [{ id: 'a', answer: 'x', custom: false }],
      note: 'n',
      dismissed: true,
    })
    expect(JSON.parse(buildAnswers(qs, [], { dismissed: true }))).toEqual({ answers: [], dismissed: true })
  })
  it('dismissBody: cancelled without input, partial answers with', () => {
    const d = { step: 0, sel: [undefined, undefined, undefined, undefined], texts: ['', '', '', ''], note: '' }
    expect(dismissBody(qs, d)).toEqual({ cancelled: true })
    expect(dismissBody(qs, undefined)).toEqual({ cancelled: true })
    const r = dismissBody(qs, { ...d, sel: ['x', undefined, undefined, undefined], texts: ['', '', 'free', ''] }) as {
      value: string
    }
    expect(JSON.parse(r.value)).toEqual({
      answers: [
        { id: 'a', answer: 'x', custom: false },
        { id: 'c', answer: 'free', custom: true },
      ],
      dismissed: true,
    })
    expect(JSON.parse((dismissBody(qs, { ...d, note: 'just a note' }) as { value: string }).value)).toEqual({
      answers: [],
      note: 'just a note',
      dismissed: true,
    })
  })
  it('picked option, Other text, free text, unanswered', () => {
    expect(
      JSON.parse(
        buildAnswers(qs, [
          { answer: 'x', custom: false },
          { answer: 'mine', custom: true },
          { answer: 'free', custom: true },
          undefined,
        ]),
      ),
    ).toEqual({
      answers: [
        { id: 'a', answer: 'x', custom: false },
        { id: 'b', answer: 'mine', custom: true },
        { id: 'c', answer: 'free', custom: true },
        { id: 'd', answer: '', custom: false },
      ],
    })
  })
})

describe('questionnaire draft', () => {
  const qs = qsOf([
    { id: 'a', prompt: 'A?', options: [{ label: 'x' }, { label: 'y' }] },
    { id: 'b', prompt: 'B?' },
  ])!
  it('round-trips including Other and note', () => {
    const d = { step: 0, sel: [OTHER, undefined], texts: ['mine', 'free'], note: 'a note' }
    expect(decodeDraft(encodeDraft(d), qs)).toEqual(d)
    const e = { step: 0, sel: ['y', undefined], texts: ['', ''], note: '' }
    expect(decodeDraft(encodeDraft(e), qs)).toEqual(e)
  })
  it('a draft without a note (older save) restores with an empty one', () => {
    expect(decodeDraft(JSON.stringify({ step: 0, sel: [null, null], texts: ['', ''] }), qs)?.note).toBe('')
  })
  it('rejects junk, length mismatch, out-of-range, unknown option', () => {
    const ok = { step: 0, sel: [null, null], texts: ['', ''] }
    expect(decodeDraft(JSON.stringify(ok), qs)).toBeDefined()
    for (const bad of [
      { ...ok, step: 1 }, // no stepper for 2 questions
      { ...ok, step: -1 },
      { ...ok, sel: [null] },
      { ...ok, texts: [''] },
      { ...ok, sel: ['z', null] },
      { ...ok, sel: [null, { other: true }] },
      { ...ok, texts: [1, ''] },
      { ...ok, note: 5 },
    ])
      expect(decodeDraft(JSON.stringify(bad), qs)).toBeUndefined()
    expect(decodeDraft('', qs)).toBeUndefined()
    expect(decodeDraft('nope', qs)).toBeUndefined()
  })
})
