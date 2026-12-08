import { describe, expect, it } from 'vitest'
import { NEAR, anchoredTarget, keepBottom, nextStuck } from '../app/utils/stick'

describe('nextStuck', () => {
  it('sticks at the bottom', () => {
    expect(nextStuck(false, 0, false)).toBe(true)
    expect(nextStuck(false, NEAR, true)).toBe(true)
    expect(nextStuck(false, NEAR, false)).toBe(true)
    expect(nextStuck(true, NEAR + 1, true)).toBe(false)
  })
  it('unsticks only on user intent', () => {
    expect(nextStuck(true, 300, true)).toBe(false)
    expect(nextStuck(true, 300, false)).toBe(true)
  })
  it('stays unstuck away from the bottom', () => {
    expect(nextStuck(false, 300, false)).toBe(false)
  })
})

describe('anchoredTarget', () => {
  it('holds still while message and reply are both visible', () => {
    expect(anchoredTarget(900, 500, 1500, 800)).toEqual({ mode: 'anchored', top: 700 })
    expect(anchoredTarget(900, 800, 1500, 800)).toEqual({ mode: 'anchored', top: 800 })
  })
  it('scrolls down only as far as needed to show the reply', () => {
    expect(anchoredTarget(900, 300, 1500, 800)).toEqual({ mode: 'anchored', top: 700 })
  })
  it('never scrolls past the message top', () => {
    expect(anchoredTarget(100, 400, 600, 800)).toEqual({ mode: 'anchored', top: 100 })
  })
  it('follows the bottom once the reply outgrows the viewport', () => {
    expect(anchoredTarget(500, 500, 1500, 800)).toEqual({ mode: 'stuck' })
  })
})

describe('keepBottom', () => {
  it('moves down when the viewport shrinks (composer grows)', () => {
    expect(keepBottom(800, 700, 500)).toBe(600)
  })
  it('moves up when the viewport grows', () => {
    expect(keepBottom(700, 800, 500)).toBe(400)
  })
  it('clamps at 0', () => {
    expect(keepBottom(700, 800, 50)).toBe(0)
  })
})
