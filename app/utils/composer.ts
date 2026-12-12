/** Textarea height for the composer: grow to content up to maxH; pin to the bottom only when typing at the end of overflowing text. */
export function fitComposer({
  contentH,
  maxH,
  selEnd,
  len,
}: {
  contentH: number
  maxH: number
  selEnd: number
  len: number
}): { height: number; pin: boolean } {
  return { height: Math.min(contentH, maxH), pin: selEnd === len && contentH > maxH }
}
