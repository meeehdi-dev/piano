export const NEAR = 24

// Stuck stays true until the user scrolls away; layout shifts and clamping never unstick.
export const nextStuck = (stuck: boolean, distanceFromBottom: number, userIntent: boolean): boolean =>
  distanceFromBottom <= NEAR ? true : userIntent ? false : stuck

// Keeps the visible bottom edge at the same content position when the viewport height changes.
export const keepBottom = (prevH: number, h: number, top: number): number => Math.max(0, top + (prevH - h))

// Anchored: keep the message at `anchorTop` and everything below it in view. Once they no longer fit, follow the bottom.
// Moves the view the least needed: it holds still while message and reply are both visible.
export const anchoredTarget = (
  anchorTop: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): { mode: 'anchored'; top: number } | { mode: 'stuck' } => {
  const bottom = Math.max(scrollHeight - clientHeight, 0)
  if (bottom > anchorTop) return { mode: 'stuck' }
  return { mode: 'anchored', top: Math.min(Math.max(scrollTop, bottom), anchorTop) }
}
