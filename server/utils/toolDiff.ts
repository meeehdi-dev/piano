/** pi's `edit` result carries a numbered `details.diff`; forwarded as is when it is a string. */
// shortcut: larger diffs are dropped (modal falls back to args.edits), raise if big edits matter
export const toolDiff = (details: unknown): string | undefined => {
  const d = (details as { diff?: unknown } | null | undefined)?.diff
  return typeof d === 'string' && d.length <= 20_000 ? d : undefined
}
