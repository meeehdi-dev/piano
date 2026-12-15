type Point = { x: number; y: number }

// Edge swipe right opens the mobile sidebar, swipe left closes it; mostly-horizontal and long enough.
export const sidebarSwipe = (start: Point, end: Point, open: boolean): 'open' | 'close' | null => {
  const dx = end.x - start.x
  const dy = Math.abs(end.y - start.y)
  if (!open && start.x <= 40 && dx >= 60 && dy < dx / 2) return 'open'
  if (open && dx <= -60 && dy < -dx / 2) return 'close'
  return null
}
