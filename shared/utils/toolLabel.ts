const KEYS = ['command', 'path', 'file_path', 'pattern', 'url', 'query', 'name']

/** One-line label for a tool's arguments: the string itself, the first known key, else JSON. */
export const toolLabel = (a: unknown): string => {
  if (typeof a === 'string') return a
  if (a && typeof a === 'object') {
    const o = a as Record<string, unknown>
    const k = KEYS.find(k => typeof o[k] === 'string')
    return k ? String(o[k]) : JSON.stringify(a)
  }
  return ''
}
