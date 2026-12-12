import { describe, expect, it } from 'vitest'
import { buildAnswers, decodeDraft, encodeDraft, OTHER, parseQuestionnaire } from '../shared/utils/questionnaire'

const j = (questions: unknown) => JSON.stringify({ questions })

describe('parseQuestionnaire', () => {
  it('accepts valid questions; allowOther defaults true with options', () => {
    expect(
      parseQuestionnaire(
        j([
          { id: 'a', prompt: 'A?', options: ['x', 'y'], recommended: 'y' },
          { id: 'b', prompt: 'B?', placeholder: 'p' },
        ]),
      ),
    ).toEqual([
      { id: 'a', prompt: 'A?', options: ['x', 'y'], allowOther: true, recommended: 'y' },
      { id: 'b', prompt: 'B?', allowOther: false, placeholder: 'p' },
    ])
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'A?', options: ['x'], allowOther: false }]))![0]!.allowOther).toBe(
      false,
    )
  })
  it('drops a recommended not in options', () => {
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'A?', options: ['x'], recommended: 'z' }]))![0]).not.toHaveProperty(
      'recommended',
    )
  })
  it('rejects duplicate or empty ids, bad prompt or options', () => {
    expect(
      parseQuestionnaire(
        j([
          { id: 'a', prompt: 'A' },
          { id: 'a', prompt: 'B' },
        ]),
      ),
    ).toBeUndefined()
    expect(parseQuestionnaire(j([{ id: ' ', prompt: 'A' }]))).toBeUndefined()
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 1 }]))).toBeUndefined()
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'A', options: [1] }]))).toBeUndefined()
  })
  it('treats empty options as free text', () => {
    const q = parseQuestionnaire(j([{ id: 'a', prompt: 'A?', options: [] }]))![0]!
    expect(q).not.toHaveProperty('options')
    expect(q.allowOther).toBe(false)
  })
  it('rejects duplicate options', () => {
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'A?', options: ['x', 'x'] }]))).toBeUndefined()
  })
  it('rejects junk, empty and too many', () => {
    for (const v of [
      undefined,
      5,
      'nope',
      '{}',
      j([]),
      j('x'),
      j(Array.from({ length: 21 }, (_, i) => ({ id: `q${i}`, prompt: 'p' }))),
    ])
      expect(parseQuestionnaire(v)).toBeUndefined()
    expect(parseQuestionnaire(j([{ id: 'a', prompt: 'x'.repeat(3000) }]))).toBeUndefined()
  })
})

describe('buildAnswers', () => {
  const qs = parseQuestionnaire(
    j([
      { id: 'a', prompt: 'A', options: ['x'] },
      { id: 'b', prompt: 'B', options: ['x'] },
      { id: 'c', prompt: 'C' },
      { id: 'd', prompt: 'D' },
    ]),
  )!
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
  const qs = parseQuestionnaire(
    j([
      { id: 'a', prompt: 'A?', options: ['x', 'y'] },
      { id: 'b', prompt: 'B?' },
    ]),
  )!
  it('round-trips including Other', () => {
    const d = { step: 1, sel: [OTHER, undefined], texts: ['mine', 'free'] }
    expect(decodeDraft(encodeDraft(d), qs)).toEqual(d)
    const e = { step: 0, sel: ['y', undefined], texts: ['', ''] }
    expect(decodeDraft(encodeDraft(e), qs)).toEqual(e)
  })
  it('rejects junk, length mismatch, out-of-range, unknown option', () => {
    const ok = { step: 0, sel: [null, null], texts: ['', ''] }
    expect(decodeDraft(JSON.stringify(ok), qs)).toBeDefined()
    for (const bad of [
      { ...ok, step: 3 },
      { ...ok, step: -1 },
      { ...ok, sel: [null] },
      { ...ok, texts: [''] },
      { ...ok, sel: ['z', null] },
      { ...ok, sel: [null, { other: true }] },
      { ...ok, texts: [1, ''] },
    ])
      expect(decodeDraft(JSON.stringify(bad), qs)).toBeUndefined()
    expect(decodeDraft('', qs)).toBeUndefined()
    expect(decodeDraft('nope', qs)).toBeUndefined()
  })
})
