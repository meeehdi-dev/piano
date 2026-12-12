/** Tiny YAML-subset frontmatter: `key: value` scalars (plain, "json-quoted" or 'single'), lists (`[a, b]` or `- item` lines), `|` / `>` blocks. Values are strings or string[]. */
export type FmValue = string | string[]
export type FmAttrs = Record<string, FmValue>
class FrontmatterError extends Error {}

const unquote = (v: string): string => {
  if (v.startsWith('"')) {
    try {
      const s = JSON.parse(v)
      if (typeof s === 'string') return s
    } catch {
      /* fall through */
    }
    throw new FrontmatterError(`Bad quoted value: ${v}`)
  }
  if (v.startsWith("'") && v.endsWith("'") && v.length > 1) return v.slice(1, -1).replace(/''/g, "'")
  return v
}
const inline = (v: string): FmValue => {
  if (!v.startsWith('[')) return unquote(v)
  if (!v.endsWith(']')) throw new FrontmatterError(`Bad list: ${v}`)
  const inner = v.slice(1, -1).trim()
  if (!inner) return []
  // split on commas outside double quotes
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!
    if (c === '\\' && q) {
      cur += c + (inner[++i] ?? '')
      continue
    }
    if (c === '"') q = !q
    if (c === ',' && !q) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((x) => unquote(x.trim()))
}

/** Splits a file into frontmatter attributes and body. No leading `---` = no attributes. Throws FrontmatterError when malformed.
 *  With `keys` only those top-level keys are read; every other line (nested maps, quoted keys, `? ` lines, ...) is skipped with its continuation lines and cannot throw. */
export const parseFrontmatter = (text: string, opts: { keys?: string[] } = {}): { attrs: FmAttrs; body: string } => {
  const { keys } = opts
  const t = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')
  if (!/^---[ \t]*\n/.test(t)) return { attrs: {}, body: t.replace(/^\n+/, '').trimEnd() }
  const lines = t.split('\n').slice(1)
  const end = lines.findIndex((l) => /^---[ \t]*$/.test(l))
  if (end < 0) throw new FrontmatterError('Frontmatter is not closed with ---')
  const attrs: FmAttrs = {}
  for (let i = 0; i < end; i++) {
    const line = lines[i]!
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const m = /^([A-Za-z_][\w-]*):[ \t]*(.*?)[ \t]*$/s.exec(line)
    if (keys && (!m || !keys.includes(m[1]!))) {
      while (i + 1 < end && /^([ \t]|- |$)/.test(lines[i + 1]!)) i++
      continue
    }
    if (!m) throw new FrontmatterError(`Cannot read frontmatter line: ${line}`)
    const [, key, val] = m as unknown as [string, string, string]
    if (val === '' || /^[|>][+-]?$/.test(val)) {
      const block: string[] = []
      while (
        i + 1 < end &&
        (lines[i + 1]!.startsWith(' ') ||
          lines[i + 1]!.startsWith('\t') ||
          lines[i + 1]!.trim() === '' ||
          lines[i + 1]!.startsWith('- '))
      )
        block.push(lines[++i]!)
      const items = block.filter((l) => l.trim())
      if (val === '' && items.length && items.every((l) => /^\s*- /.test(l)))
        attrs[key] = items.map((l) => unquote(l.replace(/^\s*- /, '').trim()))
      else if (val === '') attrs[key] = items.length ? items.map((l) => l.trim()).join(' ') : ''
      else {
        const pad = Math.min(...items.map((l) => /^\s*/.exec(l)![0].length), Infinity)
        const ls = block.map((l) => l.slice(pad === Infinity ? 0 : pad))
        attrs[key] = (val.startsWith('|') ? ls.join('\n') : ls.join(' ')).trimEnd()
      }
    } else {
      // plain one-line value + indented continuation lines = one folded plain scalar
      const cont: string[] = []
      if (!/^["'[]/.test(val)) while (i + 1 < end && /^[ \t]+\S/.test(lines[i + 1]!)) cont.push(lines[++i]!.trim())
      attrs[key] = cont.length ? [val, ...cont].join(' ') : inline(val)
    }
  }
  return {
    attrs,
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, '')
      .trimEnd(),
  }
}

// Plain scalars must survive parseFrontmatter unchanged; anything else is JSON-quoted.
const needsQuote = (s: string) => s === '' || /^[\s"'[\]{}&*!|>%@`#,?:-]/.test(s) || /:(\s|$)|\s#|\s$|\n|\r/.test(s)
const scalar = (s: string) => (needsQuote(s) ? JSON.stringify(s) : s)

/** `---` block + blank line + body. Empty-string / undefined attrs are omitted; lists are written inline. Body is written trimmed. */
export const serializeFrontmatter = (attrs: Record<string, FmValue | undefined>, body: string): string => {
  const lines = Object.entries(attrs).flatMap(([k, v]) =>
    v === undefined || v === ''
      ? []
      : [`${k}: ${Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : scalar(v)}`],
  )
  const b = body.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd()
  return `---\n${lines.join('\n')}${lines.length ? '\n' : ''}---\n${b ? `\n${b}\n` : ''}`
}

export const frontmatterErrorText = (e: unknown): string => (e instanceof Error ? e.message : 'Unreadable file')

const fmLine = (k: string, v: FmValue) =>
  `${k}: ${Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : scalar(v)}`

/** Edits only the given top-level keys (`undefined` removes one) and keeps every other line, comment and the line endings byte-identical.
 *  A key's continuation lines (indented, `- ` items, blank lines inside) go with it; new keys are appended before the closing `---`.
 *  `body` (when given) replaces everything after the block; no block yet = one is created. Throws FrontmatterError when the block is not closed. */
export const spliceFrontmatter = (text: string, set: Record<string, FmValue | undefined>, body?: string): string => {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const t = text.slice(bom.length)
  const nl = t.includes('\r\n') ? '\r\n' : '\n'
  const cr = nl === '\r\n' ? '\r' : ''
  const bodyText = (b: string) => {
    const x = b.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd()
    return x ? `${nl}${x.replace(/\n/g, nl)}${nl}` : ''
  }
  const lines = t.split('\n')
  if (!/^---[ \t]*\r?$/.test(lines[0]!)) {
    const add = Object.entries(set).flatMap(([k, v]) => (v === undefined ? [] : [fmLine(k, v)]))
    if (!add.length) return bom + (body === undefined ? t : bodyText(body).replace(/^(\r?\n)+/, ''))
    return `${bom}---${nl}${add.join(nl)}${nl}---${nl}${body === undefined ? (t ? nl + t : '') : bodyText(body)}`
  }
  const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*\r?$/.test(l))
  if (end < 0) throw new FrontmatterError('Frontmatter is not closed with ---')
  const fm = lines.slice(1, end)
  for (const [k, v] of Object.entries(set)) {
    const start = fm.findIndex((l) => l.startsWith(`${k}:`))
    let n = 0
    if (start >= 0) {
      n = 1
      while (start + n < fm.length && /^([ \t]|- |\r?$)/.test(fm[start + n]!)) n++
      while (n > 1 && /^\r?$/.test(fm[start + n - 1]!)) n--
    }
    const repl = v === undefined ? [] : [fmLine(k, v) + cr]
    if (start >= 0) fm.splice(start, n, ...repl)
    else fm.push(...repl)
  }
  const head = [lines[0]!, ...fm, lines[end]!].join('\n')
  return (
    bom +
    head +
    (body === undefined ? (end + 1 < lines.length ? '\n' + lines.slice(end + 1).join('\n') : '') : nl + bodyText(body))
  )
}
