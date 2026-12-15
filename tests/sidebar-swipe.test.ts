import { expect, it } from 'vitest'
import { sidebarSwipe } from '../app/utils/sidebarSwipe'

it('edge swipe right opens', () => expect(sidebarSwipe({ x: 10, y: 300 }, { x: 120, y: 310 }, false)).toBe('open'))
it('swipe left closes', () => expect(sidebarSwipe({ x: 200, y: 300 }, { x: 80, y: 310 }, true)).toBe('close'))
it('vertical scroll is ignored', () => {
  expect(sidebarSwipe({ x: 10, y: 300 }, { x: 80, y: 450 }, false)).toBeNull()
  expect(sidebarSwipe({ x: 200, y: 300 }, { x: 130, y: 450 }, true)).toBeNull()
})
it('mid-screen start does not open', () =>
  expect(sidebarSwipe({ x: 150, y: 300 }, { x: 300, y: 300 }, false)).toBeNull())
it('too short is ignored', () => {
  expect(sidebarSwipe({ x: 10, y: 300 }, { x: 50, y: 300 }, false)).toBeNull()
  expect(sidebarSwipe({ x: 200, y: 300 }, { x: 150, y: 300 }, true)).toBeNull()
})
it('wrong state is ignored', () => {
  expect(sidebarSwipe({ x: 10, y: 300 }, { x: 120, y: 300 }, true)).toBeNull()
  expect(sidebarSwipe({ x: 200, y: 300 }, { x: 80, y: 300 }, false)).toBeNull()
})
