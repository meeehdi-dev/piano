import { createMarkdownParser, createSerializedMarkdownParser, defineComarkPlugin, type MarkdownDocument, type Node, type ParserOptions } from 'comark'
import externalLinks from 'comark/plugins/external-links'
import footnotes from 'comark/plugins/footnotes'
import linkify from 'comark/plugins/linkify'
import security from 'comark/plugins/security'
import taskList from 'comark/plugins/task-list'
import shiki from '@comark/plugin-shiki/core'

const fnv1a = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

const isFn = (v: unknown): v is string => typeof v === 'string' && /^#?fn(ref)?-/.test(v)

/** Images become links; footnote ids/hrefs get a per-content prefix so two messages never collide. Replaces nodes, never mutates. */
const chatLinks = defineComarkPlugin(() => ({
  name: 'chat-links',
  post(state) {
    const nodes = state.tree.nodes
    const skip = state.reusableNodes?.length ?? 0
    const plain = (n: Node): Node => {
      if (!Array.isArray(n)) return n
      const [tag, attrs, ...kids] = n
      if (tag === 'img') return ['a', { href: attrs.src }, String(attrs.alt || attrs.src)]
      return [tag, attrs, ...kids.map(plain)] as Node
    }
    const section = nodes.slice(skip).find(n => Array.isArray(n) && n[0] === 'section' && n[1]?.class === 'footnotes')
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

/** footnotes() expects `[^x]` as a span token that only components() emits (and components() also eats `[x]`, `:x`). This emits just that. */
const footnoteRefs = defineComarkPlugin(() => ({
  name: 'footnote-refs',
  markdownItPlugins: [(md: any) => {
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
  }],
}))

const basePlugins = [linkify(), taskList(), footnoteRefs(), footnotes({ hr: false }), chatLinks(), externalLinks({ target: '_blank' }), security()]

/** Grammars and themes load on first parse, as their own chunk. */
let optionsP: Promise<ParserOptions> | undefined
const getOptions = () => optionsP ??= (async () => {
  const [langs, light, dark] = await Promise.all([
    Promise.all([
      import('shiki/langs/typescript.mjs'), import('shiki/langs/tsx.mjs'), import('shiki/langs/javascript.mjs'),
      import('shiki/langs/vue.mjs'), import('shiki/langs/json.mjs'), import('shiki/langs/shellscript.mjs'),
      import('shiki/langs/diff.mjs'), import('shiki/langs/css.mjs'), import('shiki/langs/html.mjs'),
      import('shiki/langs/yaml.mjs'), import('shiki/langs/python.mjs'),
    ]),
    import('shiki/themes/github-light-default.mjs'),
    import('shiki/themes/github-dark-default.mjs'),
  ])
  return {
    registerDefaultPlugins: false, // no html(): raw HTML stays literal text
    // shiki last: it must see the tree after security()
    plugins: [...basePlugins, shiki({ languages: langs.map(m => m.default), themes: { light: light.default, dark: dark.default }, inlineCode: false })],
  }
})()

let parserP: Promise<ReturnType<typeof createMarkdownParser>> | undefined
const getParser = () => parserP ??= getOptions().then(o => createMarkdownParser(o))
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
  return async (text: string, opts?: { streaming?: boolean }) => (await (p ??= getOptions().then(o => createSerializedMarkdownParser(o))))(text, opts)
}

/** Streaming text: not cached. Remembered for the live -> saved handoff. */
export async function parseLiveMarkdown(live: ReturnType<typeof createLiveParser>, text: string): Promise<MarkdownDocument> {
  const tree = await live(text, { streaming: true })
  lastLive = { text, tree }
  return tree
}
