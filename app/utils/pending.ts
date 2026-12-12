/** Optimistic sends the server just gave back (dequeue): drops one per cleared text, a queued one first,
 *  else an un-queued one (its send response may not be back yet, so `queued` can still be false). */
export const dropCleared = <P extends { text: string; queued: boolean }>(pending: P[], cleared: string[]): P[] => {
  const out = [...pending]
  for (const t of cleared) {
    const i = out.findIndex((p) => p.queued && p.text === t)
    const j = i >= 0 ? i : out.findIndex((p) => p.text === t)
    if (j >= 0) out.splice(j, 1)
  }
  return out
}

/** Esc/Ctrl+D yield only to a real modal/popover/menu: tooltips are DismissableLayers too (role=tooltip inside), but close on their own. */
export const blockingLayer = (doc: Document = document) =>
  !!doc.querySelector('[data-dismissable-layer]:not(:has([role=tooltip]))')
