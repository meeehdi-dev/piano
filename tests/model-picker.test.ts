import { describe, expect, it } from 'vitest'
import { groupModels, isPiDefault, levelFor, modelItems, shortName } from '../app/utils/modelLabel'

const m = (name: string, levels: string[], reasoning = true) => ({
  provider: 'p',
  modelId: 'x',
  name,
  reasoning,
  thinkingLevels: levels,
})

describe('modelLabel', () => {
  it('shortens names', () => {
    expect(shortName('Default (Claude Opus 5.5 (Claude Code))')).toBe('Opus 5.5')
    expect(shortName('Claude Sonnet 5.5 (Claude Code)')).toBe('Sonnet 5.5')
  })
  it('falls back on level', () => {
    const n = m('A', ['off', 'low', 'high'])
    expect(levelFor(n, 'high', 'low')).toBe('high')
    expect(levelFor(n, 'xhigh', 'low')).toBe('low')
    expect(levelFor(n, 'xhigh', 'medium')).toBe('low')
    expect(levelFor(m('B', ['off']), 'high', 'low')).toBe('off')
  })
  it('groups models by family', () => {
    const o = (name: string, modelId: string, provider = 'anthropic') => ({
      provider,
      modelId,
      name,
      reasoning: true,
      thinkingLevels: ['off'],
    })
    const list = [
      o('Default (Claude Opus 5.5)', 'default'),
      o('Claude Opus 4.6', 'opus-4-6'),
      o('Claude Opus 5.5', 'opus-5-5'),
      o('Claude Sonnet 4.5', 's45'),
      o('Claude Sonnet 5.5', 's55'),
      o('Claude Opus 5.1', 'opus-5-1'),
      o('Claude Haiku 4.5', 'claude-haiku-4-5-20251001'),
      o('Claude Haiku 5.5', 'h55'),
      o('Fable', 'fable'),
    ]
    const { top, other } = groupModels(list)
    expect(top.map((x) => x.modelId)).toEqual(['opus-5-5', 's55', 'h55', 'fable'])
    expect(other.map((x) => x.modelId)).toEqual(['default', 'opus-5-1', 'opus-4-6', 's45', 'claude-haiku-4-5-20251001'])
    expect(list.filter(isPiDefault).map((x) => x.modelId)).toEqual(['default'])
  })
  it('lists top models, then the More models label, then the others', () => {
    const o = (name: string, modelId: string) => ({
      provider: 'a',
      modelId,
      name,
      reasoning: true,
      thinkingLevels: ['off'],
    })
    expect(modelItems([o('Claude Opus 4.6', 'o46'), o('Claude Opus 5.5', 'o55')])).toEqual([
      { label: 'Claude Opus 5.5', value: 'a/o55' },
      { type: 'label', label: 'More models', value: '' },
      { label: 'Claude Opus 4.6', value: 'a/o46' },
    ])
    expect(modelItems([o('Claude Opus 5.5', 'o55')])).toEqual([{ label: 'Claude Opus 5.5', value: 'a/o55' }])
  })
  it('keeps the family suffix after the version', () => {
    const o = (name: string, modelId: string) => ({
      provider: 'g',
      modelId,
      name,
      reasoning: true,
      thinkingLevels: ['off'],
    })
    const { top, other } = groupModels([
      o('Gemini 2.5 Pro', 'pro'),
      o('Gemini 2.5 Flash', 'flash'),
      o('Gemini 2.0 Flash', 'flash-2'),
      o('Sonnet 4.5', 's'),
      o('Sonnet 4.5 (1M)', 's1m'),
    ])
    expect(top.map((x) => x.modelId)).toEqual(['pro', 'flash', 's', 's1m'])
    expect(other.map((x) => x.modelId)).toEqual(['flash-2'])
  })
})
