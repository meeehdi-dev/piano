import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDraftWriter, dropDraft, moveDraft, readDraft, writeDraft } from '../app/utils/draft'

const data = new Map<string, string>()
beforeEach(() => {
  data.clear()
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', {
    getItem: (x: string) => data.get(x) ?? null,
    setItem: (x: string, v: string) => void data.set(x, v),
    removeItem: (x: string) => void data.delete(x),
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('reads per key, empty when missing', () => {
  data.set('piano:draft:a', 'hi')
  expect(readDraft('a')).toBe('hi')
  expect(readDraft('b')).toBe('')
})

it('debounces writes', () => {
  const w = createDraftWriter(300)
  w.set('a', 'h')
  vi.advanceTimersByTime(200)
  w.set('a', 'hi')
  vi.advanceTimersByTime(200)
  expect(data.size).toBe(0)
  vi.advanceTimersByTime(100)
  expect(data.get('piano:draft:a')).toBe('hi')
})

it('flush writes pending text under its own key', () => {
  const w = createDraftWriter()
  w.set('a', 'x')
  w.flush()
  expect(data.get('piano:draft:a')).toBe('x')
  vi.advanceTimersByTime(1000)
  expect(data.size).toBe(1)
})

it('empty text removes the key and cancels pending', () => {
  const w = createDraftWriter()
  writeDraft('a', 'x')
  w.set('a', 'y')
  w.set('a', '')
  vi.advanceTimersByTime(1000)
  expect(data.size).toBe(0)
})

it('dropDraft removes; no storage is harmless', () => {
  writeDraft('a', 'x')
  dropDraft('a')
  expect(readDraft('a')).toBe('')
  vi.stubGlobal('localStorage', undefined)
  expect(() => {
    writeDraft('a', 'x')
    dropDraft('a')
  }).not.toThrow()
  expect(readDraft('a')).toBe('')
})

it('moveDraft copies to the new key and drops the old one', () => {
  writeDraft('a', 'x')
  moveDraft('a', 'b')
  expect(readDraft('b')).toBe('x')
  expect(readDraft('a')).toBe('')
  moveDraft('none', 'c')
  expect(readDraft('c')).toBe('')
})
