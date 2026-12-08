export interface Attachment { path: string; name: string; image: boolean }
export type TokenMap = Map<string, string>

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PATH = `\\/(?:\\S*\\/)?(?:piano-${UUID}\\/([A-Za-z0-9._-]+)|pi-clipboard-${UUID}\\.(png|jpe?g|gif|webp))`
const ONE = new RegExp(`^${PATH}$`, 'i')
const IMAGE = /\.(png|jpe?g|gif|webp)$/i
const TOKEN = /\[[^\][]*\]/g

export const safeName = (name: string): string => {
  const n = (name.split(/[\\/]/).pop() ?? '').replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100)
  return !n || n === '.' || n === '..' ? 'file' : n
}

export function parseAttachmentPath(token: string): Attachment | null {
  const m = ONE.exec(token)
  if (!m) return null
  const name = m[1] ?? `image.${m[2]!.toLowerCase()}`
  if (name === '.' || name === '..') return null
  return { path: token, name, image: IMAGE.test(name) }
}

/** Matches a whole whitespace-delimited path; $1 = leading boundary, $2 = the path. */
const pathRe = () => new RegExp(`(^|\\s)(${PATH})(?=\\s|$)`, 'gi')

export function splitAttachments(text: string): { text: string; files: Attachment[] } {
  const files: Attachment[] = []
  const rest = text.replace(pathRe(), (all, pre: string, path: string) => {
    const a = parseAttachmentPath(path)
    if (!a) return all
    files.push(a)
    return pre
  })
  return { text: rest.replace(/[ \t]{2,}/g, ' ').trim(), files }
}

export function tokenFor(map: TokenMap, path: string): string {
  for (const [t, p] of map) if (p === path) return t
  const name = parseAttachmentPath(path)?.name ?? safeName(path)
  const dot = name.lastIndexOf('.')
  let t = `[${name}]`
  for (let i = 2; map.has(t); i++) t = dot > 0 ? `[${name.slice(0, dot)} (${i})${name.slice(dot)}]` : `[${name} (${i})]`
  map.set(t, path)
  return t
}

export const collapse = (text: string, map: TokenMap): string =>
  text.replace(pathRe(), (all, pre: string, path: string) => (parseAttachmentPath(path) ? pre + tokenFor(map, path) : all))

export const expand = (text: string, map: TokenMap): string => text.replace(TOKEN, t => map.get(t) ?? t)

export const presentTokens = (text: string, map: TokenMap): string[] =>
  [...new Set(text.match(TOKEN) ?? [])].filter(t => map.has(t))

export function insertToken(text: string, start: number, end: number, token: string): { text: string; cursor: number } {
  const before = start > 0 && !/\s/.test(text[start - 1]!) ? ' ' : ''
  const after = end >= text.length || !/\s/.test(text[end]!) ? ' ' : ''
  const ins = before + token + after
  return { text: text.slice(0, start) + ins + text.slice(end), cursor: start + ins.length }
}

export function removeToken(text: string, token: string): string {
  const i = text.indexOf(token)
  if (i < 0) return text
  let s = i
  let e = i + token.length
  if (text[e] === ' ') e++
  else if (s > 0 && text[s - 1] === ' ') s--
  return text.slice(0, s) + text.slice(e)
}

export function deleteTokenAt(text: string, pos: number, key: 'Backspace' | 'Delete', map: TokenMap): { text: string; cursor: number } | null {
  for (const m of text.matchAll(TOKEN)) {
    if (!map.has(m[0])) continue
    const i = m.index
    if (pos === (key === 'Backspace' ? i + m[0].length : i)) return { text: text.slice(0, i) + text.slice(i + m[0].length), cursor: i }
  }
  return null
}
