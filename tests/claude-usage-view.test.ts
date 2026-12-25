import { afterEach, describe, expect, it, vi } from 'vitest'
import { useClaudeUsage } from '../app/composables/useClaudeUsage'
import { usageRow } from '../app/utils/claudeUsage'

const NOW = Date.parse('2026-12-25T12:00:00Z')
const at = (iso: string) => ({ pct: 60, resetsAt: Date.parse(iso) })

describe('usageRow', () => {
  it.each([
    ['2026-12-28T16:30:00Z', '3d 4h'],
    ['2026-12-26T12:00:00Z', '1d 0h'],
    ['2026-12-25T13:12:00Z', '1h 12m'],
    ['2026-12-25T13:00:00Z', '1h 0m'],
    ['2026-12-25T12:12:59Z', '12m'],
    ['2026-12-25T12:00:59Z', '<1m'],
  ])('reset at %s: %s', (iso, time) => {
    expect(usageRow(at(iso), NOW)).toMatchObject({ pct: 60, time, text: `60% used, resets in ${time}` })
  })
  it.each([
    [0, 0, 'bg-primary'],
    [74, 74, 'bg-primary'],
    [74.4, 74, 'bg-primary'],
    [74.6, 75, 'bg-warning'],
    [75, 75, 'bg-warning'],
    [89, 89, 'bg-warning'],
    [89.5, 90, 'bg-error'],
    [90, 90, 'bg-error'],
    [100, 100, 'bg-error'],
  ])('%d%% shows %d with %s', (raw, pct, bar) => {
    expect(usageRow({ pct: raw, resetsAt: null }, NOW)).toEqual({ pct, bar, time: '', text: `${pct}% used` })
  })
  it('a reset in the past (or now) hides the old percentage', () => {
    for (const iso of ['2026-12-25T11:59:00Z', '2026-12-25T12:00:00Z']) {
      const row = usageRow(at(iso), NOW)
      expect(row.pct).toBeUndefined()
      expect(row).toMatchObject({ time: 'reset', text: 'reset' })
    }
  })
  it('no window', () => {
    for (const w of [null, undefined]) {
      const row = usageRow(w, NOW)
      expect(row.pct).toBeUndefined()
      expect(row).toMatchObject({ time: '', text: 'unknown' })
    }
  })
})

describe('useClaudeUsage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not stack requests, and keeps the last value when one fails', async () => {
    const state = { value: undefined as unknown }
    vi.stubGlobal('useState', () => state)
    let answer!: (v: unknown) => void
    const fetch = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    vi.stubGlobal('$fetch', fetch)
    const { refresh } = useClaudeUsage()
    const first = refresh()
    await refresh()
    expect(fetch).toHaveBeenCalledTimes(1)
    const limits = { state: 'none', fiveHour: null, sevenDay: null }
    answer(limits)
    await first
    expect(state.value).toBe(limits)

    fetch.mockRejectedValueOnce(new Error('offline'))
    await refresh()
    expect(state.value).toBe(limits)
    void refresh()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
