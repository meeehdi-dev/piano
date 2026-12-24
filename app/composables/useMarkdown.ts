import {
  createMarkdownParser,
  createSerializedMarkdownParser,
  defineComarkPlugin,
  type MarkdownDocument,
  type Node,
  type ParserOptions,
} from 'comark'
import externalLinks from 'comark/plugins/external-links'
import footnotes from 'comark/plugins/footnotes'
import linkify from 'comark/plugins/linkify'
import security from 'comark/plugins/security'
import taskList from 'comark/plugins/task-list'
import { parseAttachmentPath, pathRe } from '../../shared/utils/attachments'
import { findChatRefs, chatIdOf } from '../../shared/utils/chatRefs'
import { findPaths, parseFileRef, type FileRef } from '../../shared/utils/filePaths'
import { mentionClass, mentionRanges } from '../utils/mentions'
import shiki from '@comark/plugin-shiki/core'

const fnv1a = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

const isFn = (v: unknown): v is string => typeof v === 'string' && /^#?fn(ref)?-/.test(v)

/** Images become links; an inline code span holding only a URL gets wrapped in a link; footnote ids/hrefs get a per-content prefix so two messages never collide. Replaces nodes, never mutates. */
const chatLinks = defineComarkPlugin(() => ({
  name: 'chat-links',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const plain = (n: Node, inLink = false): Node => {
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'img') return ['a', { href: attrs.src }, String(attrs.alt || attrs.src)]
      if (tag === 'pre') return n
      // no nested links
      if (
        !inLink &&
        tag === 'code' &&
        kids.length === 1 &&
        typeof kids[0] === 'string' &&
        /^https?:\/\/\S+$/i.test(kids[0])
      )
        return ['a', { href: kids[0] }, n]
      return [tag, attrs, ...kids.map((k) => plain(k as Node, inLink || tag === 'a'))] as Node
    }
    const section = nodes.slice(skip).find((n) => Array.isArray(n) && n[0] === 'section' && n[1]?.class === 'footnotes')
    // shortcut: identical footnote lists in two messages share ids, upgrade to a message-id prefix if that shows up
    const p = section ? 'm' + fnv1a(JSON.stringify(section)).toString(36).slice(0, 6) : ''
    const prefix = (n: Node): Node => {
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      const a = { ...attrs }
      if (isFn(a.id)) a.id = `${p}-${a.id}`
      if (isFn(a.href)) a.href = `#${p}-${a.href.slice(1)}`
      return [tag, a, ...kids.map(prefix)] as Node
    }
    for (let i = skip; i < nodes.length; i++) nodes[i] = section ? prefix(plain(nodes[i]!)) : plain(nodes[i]!)
  },
}))

/** Uploaded attachment paths in text become `attachment-badge` nodes (no children, so later plugins leave them alone). */
const attachments = defineComarkPlugin(() => ({
  name: 'attachments',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const walk = (n: Node): Node[] => {
      if (typeof n === 'string') {
        const out: Node[] = []
        let at = 0
        for (const m of n.matchAll(pathRe())) {
          if (!parseAttachmentPath(m[2]!)) continue
          const start = m.index + m[1]!.length
          if (start > at) out.push(n.slice(at, start))
          out.push(['attachment-badge', { path: m[2]! }] as Node)
          at = start + m[2]!.length
        }
        if (at < n.length) out.push(n.slice(at))
        return out
      }
      if (!Array.isArray(n)) return [n]
      const [tag, attrs, ...kids] = n
      if (tag === 'pre' || tag === 'code' || tag === 'a') return [n]
      return [[tag, attrs, ...kids.flatMap((k) => walk(k as Node))] as Node]
    }
    nodes.splice(skip, Infinity, ...nodes.slice(skip).flatMap(walk))
  },
}))

/** Paths in text, inline code and local links become `file-link` nodes for the viewer. Replaces nodes, never mutates. */
const filePaths = defineComarkPlugin(() => ({
  name: 'file-paths',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const ref = (r: FileRef): FileRef => ({
      path: r.path,
      ...(r.line !== undefined && { line: r.line }),
      ...(r.lineEnd !== undefined && { lineEnd: r.lineEnd }),
    })
    const walk = (n: Node): Node | Node[] => {
      // a string yields a list of nodes, an element yields one node

      if (typeof n === 'string') {
        const found = findPaths(n)
        if (!found.length) return n
        const out: Node[] = []
        let at = 0
        for (const f of found) {
          if (f.start > at) out.push(n.slice(at, f.start))
          out.push(['file-link', ref(f), n.slice(f.start, f.end)] as Node)
          at = f.end
        }
        if (at < n.length) out.push(n.slice(at))
        return out
      }
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'pre') return n
      if (tag === 'code') {
        const t = kids.length === 1 && typeof kids[0] === 'string' ? kids[0] : ''
        const [f] = findPaths(t, { whole: true })
        return f && f.start === 0 && f.end === t.length ? (['file-link', ref(f), n] as Node) : n
      }
      if (tag === 'a') {
        const r = typeof attrs?.href === 'string' && !attrs.href.startsWith('#') ? parseFileRef(attrs.href) : null
        return r ? (['file-link', ref(r), ...kids] as Node) : n
      }
      return [
        tag,
        attrs,
        ...kids.flatMap((k) => {
          const w = walk(k as Node)
          return typeof k === 'string' ? (w as Node[]) : [w as Node]
        }),
      ] as Node
    }
    for (let i = skip; i < nodes.length; i++) nodes[i] = walk(nodes[i]!) as Node
  },
}))

/** `<#chat:ID>` tokens in text and inline code become `chat-ref` nodes. Replaces nodes, never mutates. */
const chatRefs = defineComarkPlugin(() => ({
  name: 'chat-refs',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const ref = (id: string): Node => ['chat-ref', { id }, `<#chat:${id}>`] as Node
    const walk = (n: Node): Node | Node[] => {
      if (typeof n === 'string') {
        const found = findChatRefs(n)
        if (!found.length) return n
        const out: Node[] = []
        let at = 0
        for (const f of found) {
          if (f.start > at) out.push(n.slice(at, f.start))
          out.push(ref(f.id))
          at = f.end
        }
        if (at < n.length) out.push(n.slice(at))
        return out
      }
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'pre' || tag === 'a' || tag === 'file-link') return n
      if (tag === 'code') {
        const t = kids.length === 1 && typeof kids[0] === 'string' ? kids[0] : ''
        const id = t.startsWith('<#chat:') ? chatIdOf(t) : undefined
        return id ? ref(id) : n
      }
      return [
        tag,
        attrs,
        ...kids.flatMap((k) => {
          const w = walk(k as Node)
          return typeof k === 'string' ? (w as Node[]) : [w as Node]
        }),
      ] as Node
    }
    for (let i = skip; i < nodes.length; i++) nodes[i] = walk(nodes[i]!) as Node
  },
}))

/** Names (lowercased) the sidebar and project lists know; set by the app, empty in tests. */
let knownMentions: ReadonlySet<string> = new Set()
let knownKey = ''
/** Returns true when the name set changed (and the cache was dropped). */
export const setKnownMentions = (names: Iterable<string>): boolean => {
  const set = new Set([...names].map((n) => n.toLowerCase()))
  const key = [...set].sort().join('\n')
  if (key === knownKey) return false
  knownKey = key
  knownMentions = set
  cache.clear() // cached trees were built with the old names
  lastLive = undefined
  return true
}

/** Known `@name` / `@"name"` in text become a highlighted span (UI only), not in code, links or file links. Replaces nodes, never mutates. */
const mentions = defineComarkPlugin(() => ({
  name: 'mentions',
  post(state) {
    if (!knownMentions.size) return
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const isKnown = (n: string) => knownMentions.has(n.toLowerCase())
    const walk = (n: Node): Node | Node[] => {
      if (typeof n === 'string') {
        const found = mentionRanges(n, isKnown)
        if (!found.length) return n
        const out: Node[] = []
        let at = 0
        for (const f of found) {
          if (f.from > at) out.push(n.slice(at, f.from))
          out.push(['span', { class: mentionClass }, n.slice(f.from, f.to)] as Node)
          at = f.to
        }
        if (at < n.length) out.push(n.slice(at))
        return out
      }
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'pre' || tag === 'code' || tag === 'a' || tag === 'file-link' || tag === 'chat-ref') return n
      return [
        tag,
        attrs,
        ...kids.flatMap((k) => {
          const w = walk(k as Node)
          return typeof k === 'string' ? (w as Node[]) : [w as Node]
        }),
      ] as Node
    }
    for (let i = skip; i < nodes.length; i++) nodes[i] = walk(nodes[i]!) as Node
  },
}))

/** footnotes() expects `[^x]` as a span token that only components() emits (and components() also eats `[x]`, `:x`). This emits just that. */
const footnoteRefs = defineComarkPlugin(() => ({
  name: 'footnote-refs',
  markdownItPlugins: [
    (md: any) => {
      md.inline.ruler.before('link', 'footnote_ref', (state: any, silent: boolean) => {
        const m = /^\[\^([^\s\]]+)\]/.exec(state.src.slice(state.pos))
        if (!m) return false
        if (!silent) {
          state.push('mdc_inline_span_open', 'span', 1)
          state.push('text', '', 0).content = '^' + m[1]
          state.push('mdc_inline_span_close', 'span', -1)
        }
        state.pos += m[0].length
        return true
      })
    },
  ],
}))

/** A `mermaid` fence gets a `mermaid` parent holding its source; the `pre` inside is the fallback. Replaces nodes, never mutates. */
const diagrams = defineComarkPlugin(() => ({
  name: 'diagrams',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const walk = (n: Node): Node => {
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'pre') {
        const code = kids[0]
        return attrs.language === 'mermaid' && Array.isArray(code) && typeof code[2] === 'string'
          ? (['mermaid', { code: code[2] }, n] as Node)
          : n
      }
      return [tag, attrs, ...kids.map((k) => walk(k as Node))] as Node
    }
    for (let i = skip; i < nodes.length; i++) nodes[i] = walk(nodes[i]!)
  },
}))

const basePlugins = [
  linkify(),
  taskList(),
  footnoteRefs(),
  footnotes({ hr: false }),
  chatLinks(),
  attachments(),
  filePaths(),
  chatRefs(),
  mentions(),
  externalLinks({ target: '_blank' }),
  diagrams(),
  security(),
]

/** Grammars and themes load on first parse, as their own chunk. */
let optionsP: Promise<ParserOptions> | undefined
const getOptions = () =>
  (optionsP ??= (async () => {
    const [langs, light, dark] = await Promise.all([
      Promise.all([
        import('shiki/langs/typescript.mjs'),
        import('shiki/langs/tsx.mjs'),
        import('shiki/langs/javascript.mjs'),
        import('shiki/langs/vue.mjs'),
        import('shiki/langs/json.mjs'),
        import('shiki/langs/shellscript.mjs'),
        import('shiki/langs/diff.mjs'),
        import('shiki/langs/css.mjs'),
        import('shiki/langs/html.mjs'),
        import('shiki/langs/yaml.mjs'),
        import('shiki/langs/python.mjs'),
      ]),
      import('shiki/themes/github-light-default.mjs'),
      import('shiki/themes/github-dark-default.mjs'),
    ])
    return {
      registerDefaultPlugins: false, // no html(): raw HTML stays literal text
      // shiki last: it must see the tree after security()
      plugins: [
        ...basePlugins,
        shiki({
          languages: langs.map((m) => m.default),
          themes: { light: light.default, dark: dark.default },
          inlineCode: false,
        }),
      ],
    }
  })())

let parserP: Promise<ReturnType<typeof createMarkdownParser>> | undefined
const getParser = () => (parserP ??= getOptions().then((o) => createMarkdownParser(o)))
const cache = new Map<string, MarkdownDocument>()
let lastLive: { text: string; tree: MarkdownDocument } | undefined

/** Cached tree for a finished text: from the cache, or from the last live parse of the same text. */
export function peekMarkdown(text: string): MarkdownDocument | undefined {
  const hit = cache.get(text)
  if (hit) {
    cache.delete(text) // LRU: refresh
    cache.set(text, hit)
    return hit
  }
  return lastLive?.text === text ? lastLive.tree : undefined
}

/** Finished text: parsed once, cached (LRU 500). */
export async function parseMarkdown(text: string): Promise<MarkdownDocument> {
  const hit = peekMarkdown(text)
  if (hit) return hit
  const tree = await (await getParser())(text)
  if (cache.size >= 500) cache.delete(cache.keys().next().value!)
  cache.set(text, tree)
  return tree
}

/** One incremental parser per streaming message. */
export const createLiveParser = () => {
  let p: Promise<ReturnType<typeof createSerializedMarkdownParser>> | undefined
  return async (text: string, opts?: { streaming?: boolean }) =>
    (await (p ??= getOptions().then((o) => createSerializedMarkdownParser(o))))(text, opts)
}

/** Streaming text: not cached. Remembered for the live -> saved handoff. */
export async function parseLiveMarkdown(
  live: ReturnType<typeof createLiveParser>,
  text: string,
): Promise<MarkdownDocument> {
  const tree = await live(text, { streaming: true })
  lastLive = { text, tree }
  return tree
}
