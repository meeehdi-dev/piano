/** Input oldest first → output newest first, trimmed, de-duplicated (newest kept), capped. */
export function promptHistory(texts: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of texts.toReversed()) {
    const s = t.trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
    if (out.length === 100) break
  }
  return out
}

/** dir -1 = older (Up), 1 = newer (Down); index -1 = not browsing. null = nothing to do: only an empty input or an unedited recalled entry navigates. */
export function navigateHistory(
  index: number,
  history: string[],
  dir: -1 | 1,
  current: string,
): { index: number; text: string } | null {
  if (current !== history[index]) {
    if (current) return null // typed or edited text: arrows move the caret only
    index = -1
  }
  const next = index - dir
  if (next >= history.length || next < -1) return null
  return { index: next, text: next === -1 ? '' : history[next]! }
}
