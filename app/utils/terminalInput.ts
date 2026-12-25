import type { TerminalInput } from '#shared/types/chat'

/** UTF-16 units per POST: at most 3 UTF-8 bytes each, so a part stays under the server's 1 MiB. */
const PART = 340_000

/** Keys and pastes for one shell: one POST at a time (order), what waits is joined, big pastes are split. */
export const terminalInput = (
  post: (body: TerminalInput) => Promise<unknown>,
  size: () => { cols: number; rows: number },
  onError: (e: unknown) => void,
) => {
  let waiting = ''
  let resized = false
  let busy = false
  const drop = () => {
    waiting = ''
    resized = false
  }
  const flush = async () => {
    if (busy) return
    busy = true
    while (waiting || resized) {
      let end = Math.min(waiting.length, PART)
      const last = waiting.charCodeAt(end - 1)
      if (end < waiting.length && last >= 0xd800 && last <= 0xdbff) end-- // keep a surrogate pair whole
      const data = waiting.slice(0, end)
      waiting = waiting.slice(end)
      resized = false
      try {
        await post({ data, ...size() })
      } catch (e) {
        drop() // keys typed before the failure must not run later
        onError(e)
      }
    }
    busy = false
  }
  return {
    send: (data: string) => {
      waiting += data
      void flush()
    },
    resize: () => {
      resized = true
      void flush()
    },
    close: drop,
  }
}

/** The Ctrl+D that ended the shell must not go on to archive the chat (long press, double press). */
export const ignoreCtrlD = (repeat: boolean, shellEndedAt: number, now = Date.now()) =>
  repeat || now - shellEndedAt < 1000

/** The URL a click on a terminal link opens, if any: Cmd+click with a mouse, a tap with a finger or pen. */
export const linkToOpen = (uri: string, metaKey: boolean, pointerType: string) => {
  if (pointerType === 'mouse' && !metaKey) return
  const url = URL.parse(uri) // terminal output is untrusted
  return url && ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
}
