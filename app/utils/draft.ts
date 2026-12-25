const k = (key: string) => `piano:draft:${key}`
const store = () => {
  try {
    return globalThis.localStorage as Storage | undefined
  } catch {
    return undefined
  }
}

export const readDraft = (key: string) => {
  try {
    return store()?.getItem(k(key)) ?? ''
  } catch {
    return ''
  }
}
export const dropDraft = (key: string) => {
  try {
    store()?.removeItem(k(key))
  } catch {
    /* storage unavailable */
  }
}
export const writeDraft = (key: string, text: string) => {
  if (!text) return dropDraft(key)
  try {
    store()?.setItem(k(key), text)
  } catch {
    /* quota or private mode: drafts are best-effort */
  }
}

/** Debounced writer: `set` stores after `ms` of quiet (empty text is written at once); `flush` stores any pending write now. */
export const createDraftWriter = (ms = 300) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { key: string; text: string } | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (pending) writeDraft(pending.key, pending.text)
    pending = undefined
  }
  const set = (key: string, text: string) => {
    if (!text) {
      clearTimeout(timer)
      pending = undefined
      return writeDraft(key, '')
    }
    pending = { key, text }
    clearTimeout(timer)
    timer = setTimeout(flush, ms)
  }
  return { set, flush }
}

/** Stored while the chat's terminal panel shows (read/write/drop as a draft). */
export const terminalViewKey = (id: string) => `terminal:${id}`

/** Copies a draft to another key and drops the old one (a chat that got a new id). */
export const moveDraft = (from: string, to: string) => {
  const text = readDraft(from)
  if (text) writeDraft(to, text)
  dropDraft(from)
}
