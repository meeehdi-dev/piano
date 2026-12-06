import type { MDCRoot } from '@nuxtjs/mdc'

interface Node {
  type: string
  value?: string
  children?: Node[]
  position?: { start?: { offset?: number } }
  [k: string]: unknown
}

/** remark plugin: raw HTML becomes literal text (mdc's rehype-raw would render it), images become links. */
export function remarkPlain() {
  const walk = (parent: Node) => {
    if (!parent.children) return
    parent.children = parent.children.map((c): Node => {
      if (c.type === 'html') {
        const t: Node = { type: 'text', value: c.value, position: c.position }
        return ['root', 'blockquote', 'listItem'].includes(parent.type) ? { type: 'paragraph', children: [t] } : t
      }
      if (c.type === 'image') return { type: 'link', url: c.url, children: [{ type: 'text', value: String(c.alt || c.url) }] }
      if (c.type === 'imageReference') return { type: 'linkReference', identifier: c.identifier, label: c.label, referenceType: c.referenceType, children: [{ type: 'text', value: String(c.alt || c.label || c.identifier) }] }
      return c
    })
    parent.children.forEach(walk)
  }
  return (tree: Node) => walk(tree)
}

/** rehype plugin: every link opens in a new tab. */
export function rehypeNewTab() {
  const walk = (n: Node) => {
    if (n.type === 'element' && n.tagName === 'a') n.properties = { ...(n.properties as object), target: '_blank', rel: 'noopener noreferrer' }
    n.children?.forEach(walk)
  }
  return (tree: Node) => walk(tree)
}

/** rehype plugin: wraps text at or past source offset `file.data.shown` in `<span class="sf-N">`, N = `file.data.fade` (0|1). */
export function rehypeStreamFade() {
  return (tree: Node, file: { data?: { shown?: number; fade?: number } }) => {
    const shown = file.data?.shown
    if (shown == null) return
    const cls = `sf-${file.data?.fade ? 1 : 0}`
    const span = (value: string): Node => ({ type: 'element', tagName: 'span', properties: { className: [cls] }, children: [{ type: 'text', value }] })
    const walk = (parent: Node) => {
      if (!parent.children) return
      const next: Node[] = []
      for (const c of parent.children) {
        const at = c.position?.start?.offset
        if (c.type !== 'text' || at == null || !c.value) {
          walk(c)
          next.push(c)
        } else if (at >= shown) next.push(span(c.value))
        else if (at + c.value.length > shown) {
          const cut = shown - at
          next.push({ ...c, value: c.value.slice(0, cut) }, span(c.value.slice(cut)))
        } else next.push(c)
      }
      parent.children = next
    }
    walk(tree)
  }
}

type Processor = { process: (f: { value: string; data?: object }) => Promise<{ result: { body: MDCRoot } }> }
let processor: Promise<Processor> | undefined
const cache = new Map<string, MDCRoot>()
let lastLive: { text: string; tree: MDCRoot } | undefined

const run = async (value: string, data?: object) => {
  processor ??= import('@nuxtjs/mdc/runtime').then(
    m =>
      m.createParseProcessor({
        remark: { plugins: { 'remark-mdc': false, plain: { instance: remarkPlain } } },
        rehype: { plugins: { newTab: { instance: rehypeNewTab }, streamFade: { instance: rehypeStreamFade } } },
        highlight: false,
        toc: false,
      }) as unknown as Promise<Processor>,
  )
  return (await (await processor).process({ value, data })).result.body
}

/** Cached tree for a finished text: from the cache, or from the last live parse of the same text. */
export function peekMarkdown(text: string): MDCRoot | undefined {
  const hit = cache.get(text)
  if (hit) {
    cache.delete(text) // LRU: refresh
    cache.set(text, hit)
    return hit
  }
  return lastLive?.text === text ? lastLive.tree : undefined
}

/** Finished text: parsed once, cached (LRU 500). */
export async function parseMarkdown(text: string): Promise<MDCRoot> {
  const hit = peekMarkdown(text)
  if (hit) return hit
  const tree = await run(text)
  if (cache.size >= 500) cache.delete(cache.keys().next().value!)
  cache.set(text, tree)
  return tree
}

/** Streaming text: not cached; text past `shown` is wrapped for the fade. Remembered for the live -> saved handoff. */
export async function parseLiveMarkdown(text: string, shown: number, fade: number): Promise<MDCRoot> {
  const tree = await run(text, { shown, fade })
  lastLive = { text, tree }
  return tree
}
