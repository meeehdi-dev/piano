export interface Attachment {
  path: string
  name: string
  image: boolean
}
export type TokenMap = Map<string, string>

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PATH = `\\/(?:\\S*\\/)?(?:piano-${UUID}\\/([A-Za-z0-9._-]+)|pi-clipboard-${UUID}\\.(png|jpe?g|gif|webp))`
const ONE = new RegExp(`^${PATH}$`, 'i')
const IMAGE = /\.(png|jpe?g|gif|webp)$/i

export const safeName = (name: string): string => {
  const n = (name.split(/[\\/]/).pop() ?? '')
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 100)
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
export const pathRe = () => new RegExp(`(^|\\s)(${PATH})(?=\\s|$)`, 'gi')

/** The attachment path at the very start of `src` (followed by whitespace or the end), else null. */
export function leadingPath(src: string): string | null {
  const m = new RegExp(`^(${PATH})(?=\\s|$)`, 'i').exec(src)
  return m && parseAttachmentPath(m[1]!) ? m[1]! : null
}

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
