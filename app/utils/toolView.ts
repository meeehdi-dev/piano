import { chatIdOf, chatToken } from '../../shared/utils/chatRefs'
import { editRows, diffRows, type DiffRow } from './diffRows'
import { hardBreaks } from './breaks'
import { subagentSteps } from './subagentArgs'
import { mediaOf } from '../../shared/utils/media'

export type Block =
  | { kind: 'md'; label?: string; meta?: string; text: string }
  | { kind: 'text'; label?: string; meta?: string; text: string }
  | { kind: 'list'; label?: string; meta?: string; items: string[] }
  | { kind: 'diff'; label?: string; rows: DiffRow[] }
  | { kind: 'qa'; items: { q: string; a?: string; options?: string[]; recommended?: string }[] }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string'
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(str)

/** Code fence one backtick longer than the longest backtick run inside. */
export const fence = (code: string, lang = '') => {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length))
  const f = '`'.repeat(Math.max(3, longest + 1))
  return `${f}${lang}\n${code}\n${f}`
}

const LANGS: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  vue: 'vue',
  json: 'json',
  jsonc: 'json',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  diff: 'diff',
  patch: 'diff',
  css: 'css',
  html: 'html',
  yml: 'yaml',
  yaml: 'yaml',
  py: 'python',
}
export const langFromPath = (path: string) => LANGS[path.split('/').pop()!.split('.').pop()!.toLowerCase()]

const code = (text: string, lang?: string, label?: string, meta?: string): Block => ({
  kind: 'md',
  label,
  meta,
  text: fence(text, lang),
})
const text = (t: string, label?: string, meta?: string): Block => ({ kind: 'text', label, meta, text: t })

const shellLine = (parts: string[]) =>
  parts.map((p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`)).join(' ')

const edits = (a: Obj): { oldText: string; newText: string }[] | undefined => {
  const list = a.edits ?? [a]
  if (!Array.isArray(list) || !list.length) return
  return list.every((e) => isObj(e) && str(e.oldText) && str(e.newText))
    ? (list as { oldText: string; newText: string }[])
    : undefined
}

/** JSON-ish fields: strings as text (md for long prose keys), anything else as JSON. */
const fields = (a: Obj, md: string[]): Block[] =>
  Object.entries(a).map(([k, v]) =>
    str(v)
      ? md.includes(k)
        ? { kind: 'md', label: k, text: v }
        : text(v, k)
      : code(JSON.stringify(v, null, 2), 'json', k),
  )

const MD_KEYS = ['input', 'notes', 'kickoff']
const FIELD_TOOLS = (n: string) =>
  n === 'workflow_handoff' || n === 'workflow_phase' || n === 'spawn_worktree' || n.startsWith('plannotator')

/** Options are `{label, description?, recommended?}` (or plain strings in older sessions). */
const qaItem = (q: Obj) => {
  const opts = Array.isArray(q.options)
    ? q.options.map((o) =>
        str(o) ? { label: o } : isObj(o) && str(o.label) ? { label: o.label, rec: o.recommended === true } : undefined,
      )
    : []
  const labels = opts.length && opts.every(Boolean) ? opts.map((o) => o!.label) : undefined
  const rec = opts.find((o) => o && 'rec' in o && o.rec)?.label ?? (str(q.recommended) ? q.recommended : undefined)
  return {
    q: q.prompt as string,
    options: labels ?? (str(q.placeholder) ? [q.placeholder] : undefined),
    ...(labels && rec && labels.includes(rec) ? { recommended: rec } : {}),
  }
}

/** Args as blocks, or undefined (caller shows JSON) when the tool is unknown or the shape is off. `diff` = pi's diff for `edit`. */
export const argBlocks = (name: string, args: unknown, diff?: string): Block[] | undefined => {
  if (!isObj(args)) return
  const a = args
  switch (name) {
    case 'bash':
      return str(a.command)
        ? [code(a.command, 'bash', undefined, typeof a.timeout === 'number' ? `timeout ${a.timeout}s` : undefined)]
        : undefined
    case 'read': {
      if (!str(a.path)) return
      const from = typeof a.offset === 'number' ? a.offset : undefined
      const n = typeof a.limit === 'number' ? a.limit : undefined
      const meta =
        from !== undefined || n !== undefined
          ? `lines ${from ?? 1}–${n !== undefined ? (from ?? 1) + n - 1 : ''}`
          : undefined
      return [text(a.path, undefined, meta)]
    }
    case 'edit': {
      if (!str(a.path)) return
      const rows = diff
        ? diffRows(diff)
        : (() => {
            const e = edits(a)
            return e && editRows(e)
          })()
      return rows ? [{ kind: 'diff', label: a.path, rows }] : undefined
    }
    case 'write':
      return str(a.path) && str(a.content) ? [code(a.content, langFromPath(a.path), a.path)] : undefined
    case 'grep':
    case 'ls':
    case 'find': {
      const known = ['pattern', 'path', 'glob', 'limit'].filter((k) => a[k] !== undefined)
      if (!known.length || !known.every((k) => str(a[k]) || typeof a[k] === 'number')) return
      return known.map((k) => text(String(a[k]), k))
    }
    case 'send_chat': {
      if (!str(a.chat) || !str(a.text) || a.list === true) return
      return [
        { kind: 'md', label: 'to', text: chatToken(chatIdOf(a.chat) ?? a.chat) },
        { kind: 'md', text: a.text },
      ]
    }
    case 'subagent':
      return subagentSteps(args)?.map((s) => text(s.task, s.agent, s.mode))
    case 'web_search': {
      const q = str(a.query) ? [a.query] : a.queries
      return strs(q) && q.length ? [{ kind: 'list', items: q }] : undefined
    }
    case 'fetch_content': {
      const u = str(a.url) ? [a.url] : a.urls
      if (!strs(u) || !u.length) return
      return [{ kind: 'list', items: u }, ...(str(a.prompt) && a.prompt ? [text(a.prompt, 'prompt')] : [])]
    }
    case 'get_search_content': {
      if (!strs(a.findText)) return
      const meta = [
        a.responseId !== undefined && `response ${a.responseId}`,
        a.urlIndex !== undefined && `url ${a.urlIndex}`,
      ]
        .filter(Boolean)
        .join(' · ')
      return [{ kind: 'list', label: 'find', meta: meta || undefined, items: a.findText }]
    }
    case 'workflow_check':
    case 'workflow_git': {
      const extra = a.args === undefined ? [] : a.args
      if (!strs(extra)) return
      const line =
        name === 'workflow_git'
          ? str(a.action)
            ? shellLine(['git', a.action, ...extra])
            : undefined
          : str(a.executable)
            ? shellLine([a.executable, ...extra])
            : undefined
      if (!line) return
      return [
        code(line, 'bash', undefined, str(a.cwd) ? a.cwd : undefined),
        ...(str(a.reason) && a.reason ? [text(a.reason, 'reason')] : []),
      ]
    }
    case 'workflow_question':
      return str(a.question)
        ? [
            text(a.question),
            ...(strs(a.options) && a.options.length ? [{ kind: 'list', items: a.options } as Block] : []),
          ]
        : undefined
    case 'questionnaire': {
      const qs = a.questions
      if (!Array.isArray(qs) || !qs.length || !qs.every((q) => isObj(q) && str(q.id) && str(q.prompt))) return
      return [
        ...(str(a.message) && a.message.trim() ? [{ kind: 'md', text: a.message } as Block] : []),
        { kind: 'qa', items: (qs as Obj[]).map(qaItem) },
      ]
    }
    default:
      return FIELD_TOOLS(name) && Object.keys(a).length ? fields(a, MD_KEYS) : undefined
  }
}

const NOTE = '\n\nNote from the owner:\n'
const BEFORE = 'Answered before closing:\n'
const NOTICE = /\n\n(\[(?:Showing|Truncated)[^\n]*\])\s*$/

/** Result text as blocks (+ pi's trailing `[Showing …]` / `[Truncated …]` line as a notice). Not for errors. `args` is needed by read and questionnaire. */
export const resultView = (
  name: string,
  raw: string,
  diff?: string,
  args?: unknown,
): { blocks: Block[]; notice?: string } => {
  const m = NOTICE.exec(raw)
  const t = m ? raw.slice(0, m.index) : raw
  const notice = m?.[1]
  const one = (b: Block) => ({ blocks: t ? [b] : [], notice })
  const a = isObj(args) ? args : {}
  switch (name) {
    case 'bash':
    case 'grep':
    case 'ls':
    case 'find':
      return one(code(t))
    case 'read':
      return one(code(t, str(a.path) ? langFromPath(a.path) : undefined))
    case 'edit':
      return diff ? { blocks: [], notice } : one(text(t))
    case 'subagent':
    case 'web_search':
    case 'fetch_content':
    case 'get_search_content':
      return one({ kind: 'md', text: t })
    case 'new_chat':
    case 'send_chat':
      return one({ kind: 'md', text: hardBreaks(t) })
    case 'workflow_check':
    case 'workflow_git': {
      const [head = '', exit, ...rest] = t.split('\n')
      const code0 = /^Exit code: (-?\d+)/.exec(exit ?? '')
      if (!code0) return one(code(t))
      const body = rest.join('\n').replace(/^\n/, '')
      return { blocks: [code(body, undefined, head, `exit ${code0[1]}`)], notice }
    }
    case 'questionnaire': {
      const blocks = argBlocks('questionnaire', args)
      const qa = blocks?.find((b) => b.kind === 'qa')
      if (qa?.kind !== 'qa') return one(text(t))
      const ids = (a.questions as Obj[]).map((q) => String(q.id))
      const DISMISSED = 'The owner closed the questionnaire'
      const dismissed = t.startsWith(DISMISSED)
      let body = t.startsWith(NOTE.slice(2)) ? `\n\n${t}` : t
      let note: string | undefined
      const n = body.indexOf(NOTE)
      if (n >= 0) {
        note = body.slice(n + NOTE.length)
        body = body.slice(0, n)
      }
      if (dismissed) {
        const k = body.indexOf(BEFORE)
        body = k >= 0 ? body.slice(k + BEFORE.length) : ''
      }
      // Ids come in question order; a line that doesn't start the next id continues the previous (multi-line) answer.
      const answers = new Map<string, string>()
      let cur = -1
      for (const line of body ? body.split('\n') : []) {
        const j = ids.findIndex((id, x) => x > cur && line.startsWith(`${id}: `))
        if (j >= 0) {
          cur = j
          answers.set(ids[j]!, line.slice(ids[j]!.length + 2))
        } else if (cur >= 0) answers.set(ids[cur]!, `${answers.get(ids[cur]!)}\n${line}`)
        else return one(text(t))
      }
      return {
        blocks: [
          ...blocks!.filter((b) => b.kind === 'md'),
          { kind: 'qa', items: qa.items.map((q, i) => ({ ...q, a: answers.get(ids[i]!) })) },
          ...(dismissed ? [text('Replied in chat')] : []),
          ...(note ? [text(note, 'Note from the owner')] : []),
        ],
        notice,
      }
    }
    default:
      return one(text(t))
  }
}

const ICONS: Record<string, string> = {
  bash: 'terminal',
  read: 'file-text',
  edit: 'file-pen',
  write: 'file-plus',
  grep: 'search-code',
  find: 'file-search',
  ls: 'folder-open',
  web_search: 'globe',
  fetch_content: 'link',
  get_search_content: 'link',
  subagent: 'bot',
  questionnaire: 'circle-help',
  workflow_question: 'circle-help',
  send_chat: 'send',
  new_chat: 'message-square-plus',
  workflow_git: 'git-branch',
  workflow_check: 'list-checks',
}
export const toolIcon = (name: string) => `i-lucide-${ICONS[name] ?? 'wrench'}`

/** Which ends of a horizontal scroller are in view (1px tolerance for fractional scroll positions). */
export const scrollEdges = (left: number, scrollWidth: number, clientWidth: number) => ({
  start: left <= 1,
  end: left + clientWidth >= scrollWidth - 1,
})

/** Scroll distance (px) over which an edge fade shrinks to nothing, so it ends as the card reaches the edge. */
const FADE_RAMP = 96

const FADE_MAX = 32

/** Edge fade length in px for the remaining scroll distance on that side: FADE_MAX beyond the ramp, 0 within 1px of the edge (as scrollEdges). */
export const edgeFade = (distance: number) => FADE_MAX * Math.min(Math.max((distance - 1) / FADE_RAMP, 0), 1)

/** Path of a finished, successful `read` of an image or pdf (shown as a preview, not text), else ''. */
export const readMedia = (t: { name: string; args?: unknown; result?: string; isError?: boolean }) => {
  const p = isObj(t.args) && str(t.args.path) ? t.args.path : ''
  return t.name === 'read' &&
    p &&
    t.result !== undefined &&
    !t.isError &&
    ['image', 'pdf'].includes(mediaOf(p)?.kind ?? '')
    ? p
    : ''
}

/** Scroll target for a carousel arrow: first bring a cut card fully into view, then move one page, keeping the moving-direction edge flush. */
export const carouselTarget = (cards: { start: number; end: number }[], left: number, view: number, dir: 1 | -1) => {
  const eps = 1
  const right = left + view
  const cut = cards.find((c) =>
    dir > 0 ? c.start < right - eps && c.end > right + eps : c.start < left - eps && c.end > left + eps,
  )
  if (cut) return dir > 0 ? cut.end - view : cut.start
  const n = Math.max(1, cards.filter((c) => c.start >= left - eps && c.end <= right + eps).length)
  if (dir > 0) {
    const h = cards.findIndex((c) => c.start >= right - eps)
    return h < 0 ? left : cards[Math.min(h + n - 1, cards.length - 1)]!.end - view
  }
  const h = cards.findLastIndex((c) => c.end <= left + eps)
  return h < 0 ? left : cards[Math.max(h - n + 1, 0)]!.start
}
