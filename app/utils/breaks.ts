// Discord-style: single newlines become markdown hard breaks, except inside fenced code.
export function hardBreaks(text: string): string {
  const lines = text.split('\n')
  let fence: { ch: string; len: number } | null = null
  return lines
    .map((line, i) => {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (fence) {
        if (m && m[1]![0] === fence.ch && m[1]!.length >= fence.len && !m[2]!.trim()) fence = null
        return line
      }
      if (m && !(m[1]![0] === '`' && m[2]!.includes('`'))) {
        fence = { ch: m[1]![0]!, len: m[1]!.length }
        return line
      }
      return line.trim() && i < lines.length - 1 ? line + '  ' : line
    })
    .join('\n')
}
