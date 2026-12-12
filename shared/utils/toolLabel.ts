const KEYS = ['command', 'path', 'file_path', 'pattern', 'url', 'query', 'name', 'question', 'action', 'executable']

/** One-line label for a tool's arguments: the string itself, the first known key, else JSON. */
export const toolLabel = (a: unknown): string => {
  if (typeof a === 'string') return a
  if (a && typeof a === 'object') {
    const o = a as Record<string, unknown>
    const k = KEYS.find((k) => typeof o[k] === 'string')
    if (k) return String(o[k])
    const first = [o.urls, o.queries].find((v) => Array.isArray(v) && typeof v[0] === 'string') as string[] | undefined
    const q = Array.isArray(o.questions) ? (o.questions[0] as { prompt?: unknown } | undefined)?.prompt : undefined
    return first?.[0] ?? (typeof q === 'string' ? q : JSON.stringify(a))
  }
  return ''
}
