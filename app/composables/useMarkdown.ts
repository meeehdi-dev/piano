import { createMarkdownParser, createSerializedMarkdownParser, defineComarkPlugin, type MarkdownDocument, type Node } from 'comark'
import externalLinks from 'comark/plugins/external-links'
import footnotes from 'comark/plugins/footnotes'
import linkify from 'comark/plugins/linkify'
import security from 'comark/plugins/security'
import taskList from 'comark/plugins/task-list'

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

const options = {
  registerDefaultPlugins: false, // no html(): raw HTML stays literal text
  plugins: [linkify(), taskList(), footnoteRefs(), footnotes({ hr: false }), chatLinks(), externalLinks({ target: '_blank' }), security()],
}

const parser = createMarkdownParser(options)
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
  const tree = await parser(text)
  if (cache.size >= 500) cache.delete(cache.keys().next().value!)
  cache.set(text, tree)
  return tree
}

/** One incremental parser per streaming message. */
export const createLiveParser = () => createSerializedMarkdownParser(options)

/** Streaming text: not cached. Remembered for the live -> saved handoff. */
export async function parseLiveMarkdown(live: ReturnType<typeof createLiveParser>, text: string): Promise<MarkdownDocument> {
  const tree = await live(text, { streaming: true })
  lastLive = { text, tree }
  return tree
}
