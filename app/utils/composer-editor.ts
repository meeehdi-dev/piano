import type { Editor, JSONContent } from '@tiptap/core'

import { Decoration, Extension, mergeAttributes, Node } from '@tiptap/core'
import { HardBreak } from '@tiptap/extension-hard-break'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Table, TableKit, renderTableToMarkdown } from '@tiptap/extension-table'
import { watchEffect } from 'vue'

import { leadingPath, parseAttachmentPath, pathRe, tokenFor } from '../../shared/utils/attachments'
import { chatToken, findChatRefs } from '../../shared/utils/chatRefs'
import { mentionClass, mentionRanges } from './mentions'

/** The two things of TipTap's MarkdownManager the composer uses. */
export interface MarkdownLike {
  parse: (md: string) => JSONContent
  serialize: (doc: JSONContent) => string
}

/** Props for `<UEditor content-type="markdown">`: hard breaks are ours, single newlines are breaks. */
export const composerProps = {
  starterKit: { hardBreak: false, link: { autolink: false, linkOnPaste: false } },
  markdown: { markedOptions: { gfm: true, breaks: true } },
} as const

// ---------- markdown <-> doc ----------

/** The markdown string for a doc. Empty paragraphs serialize as `&nbsp;` lines; those are blank lines for us. */
// shortcut: a hand-typed line that is exactly `&nbsp;` is stripped too, upgrade when TipTap has an option for empty paragraphs.
export const toMarkdown = (m: MarkdownLike, doc: JSONContent): string =>
  m
    .serialize(doc)
    .replace(/^&nbsp;$/gm, '')
    .trimEnd()

const SEPARATOR = /^[ \t|:]*-[ \t|:-]*$/
const isSeparator = (l: string) => SEPARATOR.test(l) && l.includes('|')

/** Cells of one table row: outer pipes dropped, split on pipes outside code spans and `\|`, trimmed. */
function splitCells(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length;) {
    const c = s[i]!
    if (c === '\\' && i + 1 < s.length) {
      cur += c + s[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      let n = 1
      while (s[i + n] === '`') n++
      let close = -1
      for (let j = i + n; j < s.length;) {
        if (s[j] !== '`') {
          j++
          continue
        }
        let k = 1
        while (s[j + k] === '`') k++
        if (k === n) {
          close = j
          break
        }
        j += k
      }
      const end = close >= 0 ? close + n : i + n
      cur += s.slice(i, end)
      i = end
      continue
    }
    if (c === '|') {
      cells.push(cur)
      cur = ''
      i++
      continue
    }
    cur += c
    i++
  }
  cells.push(cur)
  return cells.map((x) => x.trim().replaceAll('\\|', '|'))
}

/** Markdown with every table reduced to cells + alignments, so padding, dash counts and outer pipes don't matter. */
export function canonTable(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.includes('|') || !isSeparator(lines[i + 1] ?? '')) {
      out.push(lines[i]!)
      continue
    }
    out.push(splitCells(lines[i]!).join('|'))
    out.push(
      splitCells(lines[++i]!)
        .map((c) => `${c.startsWith(':') ? ':' : ''}-${c.endsWith(':') ? ':' : ''}`)
        .join('|'),
    )
    while (i + 1 < lines.length && lines[i + 1]!.includes('|')) out.push(splitCells(lines[++i]!).join('|'))
  }
  return out.join('\n').trimEnd()
}

/** True when parsing `md` and writing it back gives `md` (up to table layout), i.e. nothing is lost or rewritten. */
function loadable(md: string, m: MarkdownLike): boolean {
  try {
    return canonTable(toMarkdown(m, m.parse(md))) === canonTable(md.trimEnd())
  } catch {
    return false
  }
}

const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

function literalLine(line: string): JSONContent[] {
  const out: JSONContent[] = []
  const text = (t: string) => {
    let at = 0
    for (const f of findChatRefs(t)) {
      if (f.start > at) out.push({ type: 'text', text: t.slice(at, f.start) })
      out.push({ type: 'chatRef', attrs: { id: f.id } })
      at = f.end
    }
    if (at < t.length) out.push({ type: 'text', text: t.slice(at) })
  }
  let last = 0
  for (const m of line.matchAll(pathRe())) {
    if (!parseAttachmentPath(m[2]!)) continue
    text(line.slice(last, m.index + m[1]!.length))
    out.push({ type: 'attachment', attrs: { path: m[2] } })
    last = m.index + m[0].length
  }
  text(line.slice(last))
  return out
}

/** The doc for `md`: parsed when that is lossless, else one literal paragraph (hard break per newline, attachments for paths). */
export function toDoc(md: string, m: MarkdownLike): JSONContent {
  if (!md.trim()) return EMPTY_DOC
  if (loadable(md, m)) {
    const doc = m.parse(md)
    if (doc.content?.length) return doc
  }
  const content = md.split('\n').flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...literalLine(line)])
  return { type: 'doc', content: [{ type: 'paragraph', content }] }
}

// ---------- table rule ----------

/**
 * `lines` is the paragraph's text split on newlines. Returns the lines before the table plus the table node,
 * null when the trailing lines aren't table shaped, or 'invalid' when they are but a table can't hold them as typed.
 */
export function tableFromLines(
  lines: string[],
  m: MarkdownLike,
): { before: string[]; table: JSONContent } | 'invalid' | null {
  let s = lines.length
  while (s > 0 && lines[s - 1]!.includes('|')) s--
  // a prose line with a pipe may sit above the table: the header is the line right before the first separator
  while (s + 1 < lines.length && !isSeparator(lines[s + 1]!)) s++
  if (lines.length - s < 2) return null
  const block = lines.slice(s).join('\n')
  try {
    const parsed = m.parse(block).content ?? []
    // The parser silently drops extra body cells, so compare what comes back with what was typed.
    if (
      parsed.length !== 1 ||
      parsed[0]!.type !== 'table' ||
      canonTable(toMarkdown(m, m.parse(block))) !== canonTable(block)
    )
      return 'invalid'
    return { before: lines.slice(0, s), table: parsed[0]! }
  } catch {
    return 'invalid'
  }
}

const cellText = (cell: JSONContent): boolean => {
  const json = JSON.stringify(cell.content ?? [])
  return json.includes('"text"') || json.includes('"type":"attachment"') || json.includes('hardBreak')
}

const ComposerTable = Table.extend({
  renderMarkdown(node, h) {
    const rows = [...(node.content ?? [])]
    while (rows.length > 1 && !(rows.at(-1)!.content ?? []).some(cellText)) rows.pop()
    return renderTableToMarkdown({ ...node, content: rows }, h).trim()
  },
})

/** Enter at the end of a top-level paragraph: turn trailing table-shaped lines into a table. Handled when the shape matches. */
function tableEnter(editor: Editor): boolean {
  const m = (editor as unknown as { markdown?: MarkdownLike }).markdown
  const { selection, doc } = editor.state
  const { $from } = selection
  if (
    !m ||
    !selection.empty ||
    $from.depth !== 1 ||
    $from.parent.type.name !== 'paragraph' ||
    $from.parentOffset !== $from.parent.content.size
  )
    return false
  const lines = toMarkdown(m, { type: 'doc', content: [$from.parent.toJSON()] }).split('\n')
  const found = tableFromLines(lines, m)
  if (!found) return false
  if (found === 'invalid') return editor.commands.setHardBreak()

  const table = structuredClone(found.table)
  const rows = table.content ?? []
  if (rows.length < 2) {
    const cols = rows[0]?.content?.length ?? 1
    rows.push({
      type: 'tableRow',
      content: Array.from({ length: cols }, () => ({ type: 'tableCell', content: [{ type: 'paragraph' }] })),
    })
    table.content = rows
  }
  const emptyBody = rows.length === 2 && !(rows[1]!.content ?? []).some(cellText)
  const before = found.before.length ? (toDoc(found.before.join('\n'), m).content ?? []) : []
  const from = $from.before(1)
  let tablePos = from
  return editor
    .chain()
    .command(({ tr, state }) => {
      const nodes = [...before, table].map((n) => state.schema.nodeFromJSON(n))
      tr.replaceWith(from, from + doc.child($from.index(0)).nodeSize, nodes)
      for (const n of nodes.slice(0, -1)) tablePos += n.nodeSize
      return true
    })
    .command(({ tr }) => {
      const t = tr.doc.nodeAt(tablePos)!
      const lastRow = t.child(t.childCount - 1)
      let rowPos = tablePos + 1
      for (let i = 0; i < t.childCount - 1; i++) rowPos += t.child(i).nodeSize
      const cellPos = emptyBody
        ? rowPos + 1
        : rowPos + 1 + lastRow.nodeSize - lastRow.child(lastRow.childCount - 1).nodeSize
      const cell = tr.doc.nodeAt(cellPos)!
      return !!editor.commands.setTextSelection(emptyBody ? cellPos + 2 : cellPos + cell.nodeSize - 2)
    })
    .run()
}

// ---------- extensions ----------

/** Text goes out exactly as typed: the stock serializer backslash-escapes `\`*_[]~` and HTML entities. */
// shortcut: private TipTap API, upgrade when an option exists
const patchRaw = (m: unknown) => {
  if (m) (m as { encodeTextForMarkdown: (t: string) => string }).encodeTextForMarkdown = (t) => t
}

const RawText = Extension.create({
  name: 'rawText',
  priority: 1, // after the Markdown extension, which creates the manager in onBeforeCreate
  onBeforeCreate() {
    patchRaw((this.editor as unknown as { markdown?: unknown }).markdown)
  },
})

type Highlighter = Awaited<ReturnType<(typeof import('shiki'))['getSingletonHighlighter']>>
let highlighter: Highlighter | undefined
const langLoads = new Map<string, Promise<boolean>>()
/** Loads shiki and `lang` once; resolves false for a language shiki doesn't know. */
export const loadLang = (lang: string) => {
  let p = langLoads.get(lang)
  if (!p) {
    p = import('shiki')
      .then(async (s) => {
        if (!(lang in s.bundledLanguages || lang in s.bundledLanguagesAlias)) return false
        // same themes as the rendered messages (useMarkdown)
        const h = await s.getSingletonHighlighter({ themes: ['github-light-default', 'github-dark-default'] })
        await h.loadLanguage(lang as never)
        highlighter = h
        return true
      })
      .catch(() => false)
    langLoads.set(lang, p)
  }
  return p
}

/** Shiki token decorations for every code block whose language is loaded; `missing` gets the languages still to load. */
export function codeDecorations(doc: Editor['state']['doc'], missing?: (lang: string) => void): Decoration[] {
  const out: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return
    const lang = String(node.attrs.language ?? '').toLowerCase()
    if (!lang) return false
    if (!highlighter?.getLoadedLanguages().includes(lang)) return (void missing?.(lang), false)
    try {
      const { tokens } = highlighter.codeToTokens(node.textContent, {
        lang: lang as never,
        themes: { light: 'github-light-default', dark: 'github-dark-default' },
        defaultColor: false,
      })
      for (const t of tokens.flat()) {
        if (!t.htmlStyle || !t.content.trim()) continue
        const style = Object.entries(t.htmlStyle)
          .map(([k, v]) => `${k}:${v}`)
          .join(';')
        out.push(
          Decoration.Inline(pos + 1 + t.offset, pos + 1 + t.offset + t.content.length, { class: 'code-tok', style }),
        )
      }
    } catch {
      /* decorations must not throw: leave the block plain */
    }
    return false
  })
  return out
}

/** Colors fenced code blocks that name a language (```json) with shiki tokens, like the rendered output. */
const CodeHighlight = Extension.create({
  name: 'codeHighlight',
  addDecorations() {
    const { editor } = this
    const asked = new Set<string>()
    const missing = (lang: string) => {
      if (asked.has(lang)) return
      asked.add(lang)
      void loadLang(lang).then((ok) => {
        if (ok && !editor.isDestroyed) editor.commands.updateDecorations('codeHighlight')
      })
    }
    return { shouldUpdate: ({ tr }) => tr.docChanged, create: ({ state }) => codeDecorations(state.doc, missing) }
  },
})

/** Inline decorations over the known `@mentions` in text, except in code. */
export function mentionDecorations(doc: Editor['state']['doc'], isKnown: (name: string) => boolean): Decoration[] {
  const out: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') return false
    if (!node.isText || node.marks.some((m) => m.type.name === 'code')) return
    for (const r of mentionRanges(node.text!, isKnown))
      out.push(Decoration.Inline(pos + r.from, pos + r.to, { class: mentionClass }))
  })
  return out
}

/** Highlights known `@mentions` (UI only: the text is unchanged). */
const MentionHighlight = Extension.create<{ isKnown: (name: string) => boolean }>({
  name: 'mentionHighlight',
  addOptions: () => ({ isKnown: () => false }),
  addDecorations() {
    const { isKnown } = this.options
    return { shouldUpdate: ({ tr }) => tr.docChanged, create: ({ state }) => mentionDecorations(state.doc, isKnown) }
  },
})

/** A pasted/uploaded file's path, shown as a `[name.ext]` chip and written as the bare path. */
const Attachment = Node.create<{ isMissing?: (path: string) => boolean }, { labels: Map<string, string> }>({
  name: 'attachment',
  group: 'inline',
  inline: true,
  atom: true,
  addOptions: () => ({}),
  addStorage: () => ({ labels: new Map() }),
  addAttributes: () => ({ path: { default: '' } }),
  parseHTML: () => [
    { tag: 'span[data-type="attachment"]', getAttrs: (el) => ({ path: (el as HTMLElement).dataset.path ?? '' }) },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes({ 'data-type': 'attachment', 'data-path': node.attrs.path }, HTMLAttributes),
    node.attrs.path,
  ],
  renderText: ({ node }) => node.attrs.path,
  markdownTokenName: 'attachment',
  markdownTokenizer: {
    name: 'attachment',
    level: 'inline',
    start(src: string) {
      // marked passes src.slice(1), so only a path after whitespace counts; a path at the start is tried by `tokenize` directly.
      for (const m of src.matchAll(pathRe())) if (m[1] && parseAttachmentPath(m[2]!)) return m.index + m[1].length
      return -1
    },
    tokenize(src: string) {
      const path = leadingPath(src)
      return path ? { type: 'attachment', raw: path, path } : undefined
    },
  },
  parseMarkdown: (token, h) => h.createNode('attachment', { path: token.path }),
  renderMarkdown: (node) => node.attrs?.path ?? '',
  addNodeView() {
    const { isMissing } = this.options
    const { labels } = this.storage
    return ({ node }) => {
      const path: string = node.attrs.path
      const dom = document.createElement('span')
      dom.className = 'rounded px-1 py-0.5 text-sm'
      dom.textContent = tokenFor(labels, path)
      const stop = watchEffect(() => {
        const missing = isMissing?.(path) ?? false
        dom.classList.toggle('bg-error/20', missing)
        dom.classList.toggle('bg-primary/20', !missing)
      })
      return { dom, destroy: stop }
    }
  },
})

/** A `<#chat:ID>` token, shown as a chip with the chat's title and written back as the token. */
const ChatRefNode = Node.create<{ chatTitle?: (id: string) => string | undefined }>({
  name: 'chatRef',
  group: 'inline',
  inline: true,
  atom: true,
  addOptions: () => ({}),
  addAttributes: () => ({ id: { default: '' } }),
  parseHTML: () => [
    { tag: 'span[data-type="chat-ref"]', getAttrs: (el) => ({ id: (el as HTMLElement).dataset.id ?? '' }) },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes({ 'data-type': 'chat-ref', 'data-id': node.attrs.id }, HTMLAttributes),
    chatToken(node.attrs.id),
  ],
  renderText: ({ node }) => chatToken(node.attrs.id),
  markdownTokenName: 'chatRef',
  markdownTokenizer: {
    name: 'chatRef',
    level: 'inline',
    start: (src: string) => src.indexOf('<#chat:'),
    tokenize(src: string) {
      const f = findChatRefs(src.slice(0, 120))[0] // a token is at most 108 chars
      return f?.start === 0 ? { type: 'chatRef', raw: src.slice(0, f.end), id: f.id } : undefined
    },
  },
  parseMarkdown: (token, h) => h.createNode('chatRef', { id: token.id }),
  renderMarkdown: (node) => chatToken(node.attrs?.id ?? ''),
  addNodeView() {
    const { chatTitle } = this.options
    return ({ node }) => {
      const id: string = node.attrs.id
      const dom = document.createElement('span')
      dom.className = 'rounded bg-elevated px-1 py-0.5 text-sm'
      dom.title = chatToken(id)
      const stop = watchEffect(() => {
        const title = chatTitle?.(id)
        dom.textContent = `# ${title ?? id.slice(0, 8)}`
        dom.classList.toggle('text-muted', title === undefined)
      })
      return { dom, destroy: stop }
    }
  },
})

/** A line that is exactly ``` plus an optional language (```json). Returns the language ('' if none), or null when the line isn't a fence. */
export const fenceLanguage = (line: string) => /^```([\w+#.-]*)$/.exec(line)?.[1] ?? null

/** First and last cursor positions of a doc (inside its first / last textblock). */
function docBounds(doc: Editor['state']['doc']): [number, number] {
  let start = 1
  let end = doc.content.size - 1
  let found = false
  doc.descendants((n, pos) => {
    if (!n.isTextblock) return
    if (!found) {
      start = pos + 1
      found = true
    }
    end = pos + n.nodeSize - 1
  })
  return [start, end]
}

export interface ComposerKeyOptions {
  onSubmit: () => void
  onHistory?: (dir: 'up' | 'down') => void
  /** Alt+ArrowUp: return true when handled (else the key falls through). */
  onDequeue?: () => boolean
}

/** Shift+Enter: nothing in a table, a newline in code, else a hard break. */
const shiftEnter = (editor: Editor): boolean => {
  if (editor.isActive('table')) return true
  if (editor.isActive('codeBlock')) return editor.commands.newlineInCode()
  if (!editor.commands.setHardBreak()) return false
  redrawGeckoCaret(editor)
  return true
}

// shortcut: prosemirror-view >=1.43 dropped the gecko range workaround for a caret after a BR (#1073); drop this once upstream fixes it.
const redrawGeckoCaret = (editor: Editor) => {
  if (
    typeof navigator === 'undefined' ||
    !/gecko\/\d/i.test(navigator.userAgent) ||
    /edge?\//i.test(navigator.userAgent)
  )
    return
  const sel = window.getSelection()
  if (!sel) return
  const { focusNode: node, focusOffset: offset } = sel
  if (
    !node ||
    !sel.anchorNode ||
    sel.anchorNode !== node ||
    sel.anchorOffset !== offset ||
    !editor.view.dom.contains(node)
  )
    return
  const range = document.createRange()
  range.setEnd(node, offset)
  range.setStart(node, offset)
  sel.removeAllRanges()
  sel.addRange(range)
}

/**
 * For `editor-props.handleDOMEvents.keydown`: iOS ProseMirror re-dispatches Enter without shiftKey (which submits),
 * so Shift+Enter is handled here, before its own keydown handler.
 */
export const shiftEnterKeydown =
  (editor: Editor) =>
  (_view: unknown, e: KeyboardEvent): boolean => {
    if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false
    e.preventDefault()
    return shiftEnter(editor)
  }

/**
 * Enter sends (code blocks and list items keep it; a typed fence line or table opens a block), Shift+Enter is a
 * hard break, Ctrl+C clears like pi, and ArrowUp/Down at the document's ends walk the prompt history.
 */
const composerKeys = (o: ComposerKeyOptions) =>
  Extension.create({
    name: 'composerKeys',
    priority: 1000,
    addKeyboardShortcuts() {
      const inTable = (e: Editor) => e.isActive('table')
      const edge = (e: Editor, dir: 'up' | 'down') => {
        if (!o.onHistory || !e.state.selection.empty) return false
        const [start, end] = docBounds(e.state.doc)
        if (e.state.selection.from !== (dir === 'up' ? start : end)) return false
        o.onHistory(dir)
        return true
      }
      return {
        Enter: ({ editor }) => {
          if (editor.isActive('codeBlock') || editor.isActive('listItem') || editor.isActive('taskItem')) return false
          if (tableEnter(editor)) return true
          const { $from, empty } = editor.state.selection
          const submit = () => (o.onSubmit(), true)
          if (!empty || $from.parent.type.name !== 'paragraph' || $from.parentOffset !== $from.parent.content.size)
            return submit()
          let breakAt = -1
          let line = ''
          $from.parent.forEach((n, off) => {
            if (n.type.name === 'hardBreak') {
              breakAt = $from.start() + off
              line = ''
            } else line += n.isText ? n.text : '\0'
          })
          const lang = fenceLanguage(line)
          if (lang === null) return submit()
          const c = editor.chain().command(({ tr }) => {
            tr.delete(breakAt >= 0 ? breakAt : $from.start(), $from.end())
            return true
          })
          if (breakAt >= 0) c.splitBlock()
          return c.setCodeBlock(lang ? { language: lang } : undefined).run()
        },
        'Shift-Enter': ({ editor }) => shiftEnter(editor),
        'Mod-Enter': ({ editor }) => inTable(editor),
        'Ctrl-c': ({ editor }) => editor.commands.clearContent(true),
        ArrowUp: ({ editor }) => edge(editor, 'up'),
        ArrowDown: ({ editor }) => edge(editor, 'down'),
        'Alt-ArrowUp': () => o.onDequeue?.() ?? false,
      }
    },
  })

/** The extensions the composer adds on top of StarterKit (configured with `composerProps.starterKit`). */
export const composerExtensions = (
  o: ComposerKeyOptions & {
    isMissing?: (path: string) => boolean
    chatTitle?: (id: string) => string | undefined
    isMention?: (name: string) => boolean
  },
) => [
  RawText,
  HardBreak.extend({ renderMarkdown: () => '\n' }),
  Attachment.configure({ isMissing: o.isMissing }),
  ChatRefNode.configure({ chatTitle: o.chatTitle }),
  TableKit.configure({ table: false }),
  ComposerTable.configure({ resizable: false }),
  TaskList,
  TaskItem.configure({ nested: true }),
  CodeHighlight,
  MentionHighlight.configure({ isKnown: (n) => o.isMention?.(n) ?? false }),
  composerKeys(o),
]

/** Paste handler (for `editor-props`): text/plain goes through `toDoc`, so what was copied is what lands. Files are left to the caller. */
export const pasteText =
  (editor: Editor) =>
  (_view: unknown, event: ClipboardEvent): boolean => {
    const data = event.clipboardData
    const text = data?.getData('text/plain')
    const m = (editor as unknown as { markdown?: MarkdownLike }).markdown
    if (!text || !m || data?.files.length) return false
    event.preventDefault()
    if (editor.isActive('codeBlock')) return editor.commands.insertContent({ type: 'text', text })
    const c = toDoc(text, m).content ?? []
    // a single paragraph goes in as inline content, so pasting mid-paragraph doesn't split it
    return editor.commands.insertContent(c.length === 1 && c[0]!.type === 'paragraph' ? (c[0]!.content ?? []) : c)
  }

/** The markdown string to send for the editor's current content. */
export const editorMarkdown = (editor: Editor): string => {
  const m = (editor as unknown as { markdown?: MarkdownLike }).markdown
  return m ? toMarkdown(m, editor.getJSON()) : ''
}
