/** Appends `selected` to `draft` as a markdown blockquote, followed by a blank line for the reply. */
export function quoteReply(draft: string, selected: string): string {
  const sel = selected.replace(/\r\n/g, '\n').trim()
  if (!sel) return draft
  // shortcut: markdown-like selections (headings, lists) that don't round-trip load as a literal paragraph in the composer; upgrade by quoting the source markdown if it bites.
  const quote = sel
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n')
  return (draft.trim() ? `${draft.trimEnd()}\n\n` : '') + `${quote}\n\n`
}
