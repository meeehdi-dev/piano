import { diffWords } from 'diff'

export type DiffPart = { text: string; changed: boolean }
export type DiffRow = { sign: '+' | '-' | ' '; num?: string; parts: DiffPart[] }

const tabs = (s: string) => s.replace(/\t/g, '   ')
const plain = (text: string): DiffPart[] => [{ text, changed: false }]

/** Port of pi's renderIntraLineDiff: the common indent is split off first so a leading insertion can't eat it. */
const intra = (oldText: string, newText: string): [DiffPart[], DiffPart[]] => {
  let n = 0
  while (n < oldText.length && oldText[n] === newText[n] && /\s/.test(oldText[n]!)) n++
  const indent = oldText.slice(0, n)
  const removed: DiffPart[] = []
  const added: DiffPart[] = []
  const push = (to: DiffPart[], text: string, changed: boolean) => {
    if (text) to.push({ text, changed })
  }
  push(removed, indent, false)
  push(added, indent, false)
  let firstR = true
  let firstA = true
  for (const p of diffWords(oldText.slice(n), newText.slice(n))) {
    if (p.removed || p.added) {
      const to = p.removed ? removed : added
      let v = p.value
      if (p.removed ? firstR : firstA) {
        const ws = /^\s*/.exec(v)![0]
        push(to, ws, false)
        v = v.slice(ws.length)
        if (p.removed) firstR = false
        else firstA = false
      }
      push(to, v, true)
    } else {
      push(removed, p.value, false)
      push(added, p.value, false)
    }
  }
  return [removed, added]
}

type Line = { num?: string; text: string }
/** A run of removed then added lines; exactly one of each gets word marks (as pi). */
const run = (removed: Line[], added: Line[]): DiffRow[] => {
  const one = removed.length === 1 && added.length === 1
  const [rp, ap] = one ? intra(tabs(removed[0]!.text), tabs(added[0]!.text)) : [undefined, undefined]
  return [
    ...removed.map((l): DiffRow => ({ sign: '-', num: l.num, parts: rp ?? plain(tabs(l.text)) })),
    ...added.map((l): DiffRow => ({ sign: '+', num: l.num, parts: ap ?? plain(tabs(l.text)) })),
  ]
}

const LINE = /^([+-\s])(\s*\d*)\s(.*)$/

/** pi's numbered diff text (`+12 text`, `-12 text`, ` 12 text`, `    ...`) -> rows. Unparseable lines become context. */
export const diffRows = (text: string): DiffRow[] => {
  const lines: (Line & { sign: string })[] = text.split('\n').map((l) => {
    const m = LINE.exec(l)
    return m
      ? { sign: m[1] === '+' || m[1] === '-' ? m[1] : ' ', num: m[2]!.trim() || undefined, text: m[3]! }
      : { sign: ' ', num: undefined, text: l }
  })
  const rows: DiffRow[] = []
  for (let i = 0; i < lines.length;) {
    const l = lines[i]!
    if (l.sign === ' ') {
      rows.push({ sign: ' ', num: l.num, parts: plain(tabs(l.text)) })
      i++
      continue
    }
    const take = (sign: string) => {
      const out: Line[] = []
      while (i < lines.length && lines[i]!.sign === sign) {
        const x = lines[i++]!
        out.push(x)
      }
      return out
    }
    const removed = take('-')
    rows.push(...run(removed, take('+')))
  }
  return rows
}

/** Edits without pi's diff (live, or too large): old lines as -, new as +, no line numbers. */
export const editRows = (edits: { oldText: string; newText: string }[]): DiffRow[] =>
  edits.flatMap((e, i) => [
    ...(i ? [{ sign: ' ' as const, parts: plain('...') }] : []),
    ...run(
      e.oldText.split('\n').map((text) => ({ text })),
      e.newText.split('\n').map((text) => ({ text })),
    ),
  ])

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** `git diff` unified output -> rows (via pi's numbered format); headers dropped, hunks separated by `...`. */
export const unifiedRows = (text: string): DiffRow[] => {
  const out: string[] = []
  let o = 0
  let n = 0
  let inHunk = false
  for (const l of text.split('\n')) {
    const h = HUNK.exec(l)
    if (h) {
      if (inHunk) out.push('  ...')
      o = Number(h[1])
      n = Number(h[2])
      inHunk = true
    } else if (inHunk && l[0] === '+') out.push(`+${n++} ${l.slice(1)}`)
    else if (inHunk && l[0] === '-') out.push(`-${o++} ${l.slice(1)}`)
    else if (inHunk && l[0] === ' ') {
      out.push(` ${n++} ${l.slice(1)}`)
      o++
    }
  }
  return out.length ? diffRows(out.join('\n')) : []
}
