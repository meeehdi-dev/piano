export type FileRef = { path: string; line?: number; lineEnd?: number }
export type FoundPath = FileRef & { start: number; end: number }

const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const LINE_SUFFIX = [/#L(\d+)(?:-L?(\d+))?$/, /:(\d+)(?:[-–](\d+)|:\d+)?$/] // `:12:3` is line:col, `:12-20` a range

/** A path (or `path:line`, `path#L12`) the file viewer could open, or null for URLs, anchors and the like. */
export function parseFileRef(s: string): FileRef | null {
  let p = s
  try {
    p = decodeURI(s)
  } catch {
    /* keep raw */
  }
  if (p.startsWith('#') || p.startsWith('//') || p.startsWith('?')) return null
  let line: number | undefined
  let lineEnd: number | undefined
  for (const re of LINE_SUFFIX) {
    const m = re.exec(p)
    if (m) {
      line = Number(m[1])
      if (m[2] && Number(m[2]) > line) lineEnd = Number(m[2])
      p = p.slice(0, m.index)
      break
    }
  }
  // scheme is checked after the suffix is cut, so `foo.ts:12` is not read as scheme `foo.ts:`
  if (!p || SCHEME.test(p) || ['/', '~', '.', '..'].includes(p)) return null
  return line === undefined ? { path: p } : lineEnd === undefined ? { path: p, line } : { path: p, line, lineEnd }
}

const TOKEN = /[^\s"'`()[\]{}<>,]+/g
const TRAIL = /[.,;:!?)\]'"]+$/
const NAME_END = /[\p{L}\p{N}_-]$/u
const BARE = /^[\w-][\w.-]*\.[A-Za-z0-9]+(?:#L\d+(?:-L?\d+)?|:\d+(?:[-–]\d+|:\d+)?)?$/

/** Path-like tokens in free text. `whole`: the text is one inline-code span, so a bare `name.ext` counts. */
export function findPaths(text: string, opts: { whole?: boolean } = {}): FoundPath[] {
  const out: FoundPath[] = []
  for (const m of text.matchAll(TOKEN)) {
    if (text[m.index - 1] === '<') continue // closing tag, `</script>`
    const tok = m[0].replace(TRAIL, '')
    if (!tok || tok.includes('://') || tok.startsWith('//') || /^www\./i.test(tok)) continue
    const slash = /^(\/|~\/|\.\/|\.\.\/)/.test(tok) || (tok.includes('/') && NAME_END.test(tok))
    const bare = !!opts.whole && tok.length === text.length && BARE.test(tok)
    if (!slash && !bare) continue
    const ref = parseFileRef(tok)
    if (!ref) continue
    out.push({ ...ref, start: m.index, end: m.index + tok.length })
    if (out.length >= 200) break
  }
  return out
}
