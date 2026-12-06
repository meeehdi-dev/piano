import { describe, expect, it } from 'vitest'
import { levelFor, shortName, triggerLabel } from '../app/utils/modelLabel'

const m = (name: string, levels: string[], reasoning = true) => ({ provider: 'p', modelId: 'x', name, reasoning, thinkingLevels: levels })

describe('modelLabel', () => {
  it('shortens names', () => {
    expect(shortName('Default (Claude Opus 5.5 (Claude Code))')).toBe('Opus 5.5')
    expect(shortName('Claude Sonnet 5.5 (Claude Code)')).toBe('Sonnet 5.5')
  })
  it('builds the trigger label', () => {
    expect(triggerLabel(m('Claude Opus 5.5', ['off', 'low', 'medium']), 'medium')).toBe('Opus 5.5 · Medium')
    expect(triggerLabel(m('Claude Opus 5.5', ['off']), 'off')).toBe('Opus 5.5')
    expect(triggerLabel(m('Haiku', [], false), 'low')).toBe('Haiku')
    expect(triggerLabel(m('Haiku', ['off', 'low']), undefined)).toBe('Haiku')
  })
  it('falls back on level', () => {
    const n = m('A', ['off', 'low', 'high'])
    expect(levelFor(n, 'high', 'low')).toBe('high')
    expect(levelFor(n, 'xhigh', 'low')).toBe('low')
    expect(levelFor(n, 'xhigh', 'medium')).toBe('low')
    expect(levelFor(m('B', ['off']), 'high', 'low')).toBe('off')
  })
})
