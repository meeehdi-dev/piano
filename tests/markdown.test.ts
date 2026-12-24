import { describe, expect, it } from 'vitest'
import {
  createLiveParser,
  parseLiveMarkdown,
  parseMarkdown,
  peekMarkdown,
  setKnownMentions,
} from '../app/composables/useMarkdown'

const find = (n: any, pred: (n: any[]) => boolean, out: any[][] = []): any[][] => {
  if (Array.isArray(n)) {
    if (pred(n)) out.push(n)
    n.slice(2).forEach((c) => find(c, pred, out))
  }
  return out
}
const all = (doc: { nodes: any[] }, pred: (n: any[]) => boolean) => doc.nodes.flatMap((n) => find(n, pred))
const tags = (doc: { nodes: any[] }, ...t: string[]) => all(doc, (n) => t.includes(n[0]))
const ids = (doc: { nodes: any[] }) =>
  [...JSON.stringify(doc.nodes).matchAll(/"(?:id|href)":"#?([^"]*fn[^"]*)"/g)].map((m) => m[1]!)

describe('parseMarkdown', () => {
  it('serves finished text from the cache', async () => {
    const a = await parseMarkdown('cached **text**')
    expect(await parseMarkdown('cached **text**')).toBe(a)
  })

  it('keeps raw html as literal text', async () => {
    const doc = await parseMarkdown(
      '<script>x</script>\n\n<img src=x onerror=y>\n\na <b>a</b> b\n\n<div>\nblock\n</div>\n\n<iframe src=x></iframe>',
    )
    expect(tags(doc, 'script', 'img', 'b', 'div', 'iframe')).toEqual([])
    const s = JSON.stringify(doc.nodes)
    expect(s).toContain('<script>x</script>')
    expect(s).toContain('<img src=x onerror=y>')
    expect(s).toContain('<b>')
    expect(s).toContain('<div>')
  })

  it('never yields a javascript: href', async () => {
    const doc = await parseMarkdown('[x](javascript:alert(1))')
    expect(all(doc, (n) => String(n[1]?.href).toLowerCase().startsWith('javascript:'))).toEqual([])
  })

  it('turns inline and reference images into new-tab links', async () => {
    const doc = await parseMarkdown('![a](http://x/y.png)\n\n![x][r]\n\n[r]: https://evil/t.png')
    expect(tags(doc, 'img')).toEqual([])
    const links = tags(doc, 'a')
    expect(links.map((l) => l[1].href)).toEqual(['http://x/y.png', 'https://evil/t.png'])
    expect(links.every((l) => l[1].target === '_blank')).toBe(true)
  })

  it('opens external and bare links in a new tab, footnote links stay in page', async () => {
    const doc = await parseMarkdown('see [a](https://a.dev) and https://b.dev and c[^1]\n\n[^1]: note')
    const links = tags(doc, 'a')
    const ext = links.filter((l) => l[1].href.startsWith('https:'))
    expect(ext).toHaveLength(2)
    for (const l of ext) expect(l[1]).toMatchObject({ target: '_blank', rel: 'nofollow noopener noreferrer' })
    const fn = links.filter((l) => l[1].href?.startsWith('#'))
    expect(fn.length).toBeGreaterThan(0)
    expect(fn.every((l) => l[1].target === undefined)).toBe(true)
  })

  it('links an inline code span that is only a URL, in a new tab, keeping the code', async () => {
    const doc = await parseMarkdown('at `https://a.dev` and `curl https://b.dev` and [`https://c.dev`](https://d.dev)')
    const links = tags(doc, 'a')
    expect(links.map((l) => l[1].href)).toEqual(['https://a.dev', 'https://d.dev'])
    expect(links[0]![1].target).toBe('_blank')
    expect(links[0]![2][0]).toBe('code')
  })

  it('turns an image inside a link into a link too', async () => {
    expect(tags(await parseMarkdown('[![alt](https://x/i.png)](https://l.dev)'), 'img')).toEqual([])
  })

  it('renders footnotes with a prefixed id scheme and no hr', async () => {
    const doc = await parseMarkdown('Hi[^x]\n\n[^x]: the note')
    const ref = tags(doc, 'sup')[0]!
    expect(ref[1].class).toBe('footnote-ref')
    expect(find(ref, (n) => n[0] === 'a')[0]![1].href).toMatch(/^#m[0-9a-z]+-fn-x$/)
    const section = tags(doc, 'section')[0]!
    expect(section[1].class).toBe('footnotes')
    const li = find(section, (n) => n[0] === 'li')[0]!
    expect(li[1].id).toMatch(/^m[0-9a-z]+-fn-x$/)
    const back = find(li, (n) => n[1]?.class === 'footnote-backref')[0]!
    expect(back[1].href).toBe(`#${find(ref, (n) => n[0] === 'a')[0]![1].id}`)
    expect(tags(doc, 'hr')).toEqual([])
    expect(find(section, (n) => n[1]?.class === 'footnotes-list')[0]![0]).toBe('ol')
  })

  it('footnote prefix is stable for the same text and differs otherwise', async () => {
    const md = 'a[^1]\n\n[^1]: one'
    const a = await parseMarkdown(md)
    const live = await parseLiveMarkdown(createLiveParser(), md)
    expect(ids(live)).toEqual(ids(a))
    expect(ids(await parseMarkdown('a[^1]\n\n[^1]: two'))).not.toEqual(ids(a))
  })

  it('auto-closes incomplete syntax while streaming and prefixes ids once', async () => {
    const live = createLiveParser()
    expect(tags(await parseLiveMarkdown(live, '**bold'), 'strong')).toHaveLength(1)
    expect(tags(await parseLiveMarkdown(createLiveParser(), '```ts\nconst a = 1'), 'pre')).toHaveLength(1)
    const p = createLiveParser()
    let doc
    for (const t of ['a[^1]\n\n[^1]: o', 'a[^1]\n\n[^1]: on', 'a[^1]\n\n[^1]: one\n\nmore text'])
      doc = await parseLiveMarkdown(p, t)
    for (const id of ids(doc!)) expect(id).toMatch(/^m[0-9a-z]+-fn(ref)?-1$/)
  })

  it('leaves brackets and colons alone', async () => {
    const s = JSON.stringify((await parseMarkdown('array[0] [note] :foo\n\n::box\nhi\n::')).nodes)
    expect(s).toContain('array[0] [note] :foo')
    expect(s).not.toContain('"box"')
  })

  it('supports GFM', async () => {
    const doc = await parseMarkdown(
      '| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~\n\n- [x] done\n- [ ] todo\n\n```ts\nlet a\n```',
    )
    expect(tags(doc, 'table')).toHaveLength(1)
    expect(tags(doc, 'del')).toHaveLength(1)
    expect(tags(doc, 'input')).toHaveLength(2)
    const pre = tags(doc, 'pre')[0]!
    expect(pre[1].language).toBe('ts')
    expect(pre[2][0]).toBe('code')
  })
})

describe('syntax highlighting', () => {
  const styled = (doc: { nodes: any[] }) => all(doc, (n) => n[0] === 'span' && /--shiki-/.test(String(n[1]?.style)))

  it('highlights a known language fence', async () => {
    expect(styled(await parseMarkdown('```ts\nconst a: number = 1\n```')).length).toBeGreaterThan(0)
  })

  it('leaves an unknown language plain', async () => {
    expect(styled(await parseMarkdown('```nope\nconst a = 1\n```'))).toEqual([])
  })

  it('keeps <script> in a code block as text', async () => {
    const doc = await parseMarkdown('```html\n<script>x</script>\n```')
    expect(tags(doc, 'script')).toEqual([])
    expect(JSON.stringify(doc.nodes)).toContain('script')
  })

  it('streaming: an unclosed fence parses, the finished text is highlighted', async () => {
    const live = createLiveParser()
    await expect(parseLiveMarkdown(live, 'x\n\n```ts\nconst a = ')).resolves.toBeTruthy()
    expect(styled(await parseLiveMarkdown(live, 'x\n\n```ts\nconst a = 1\n```')).length).toBeGreaterThan(0)
  })
})

describe('file links', () => {
  const links = (doc: { nodes: any[] }) => tags(doc, 'file-link')

  it('wraps an inline code path', async () => {
    const [l] = links(await parseMarkdown('open `src/a.ts:12` now'))
    expect(l![1]).toEqual({ path: 'src/a.ts', line: 12 })
    expect(l![2][0]).toBe('code')
  })

  it('finds paths in plain text only, not in links or code blocks (a whole code span may be a bare name.ext)', async () => {
    const doc = await parseMarkdown(
      'see src/a.ts and `console.log`\n\n[to ./b/c.ts](https://e.com)\n\n```\n/x/y.ts\n```',
    )
    expect(links(doc).map((l) => l[1].path)).toEqual(['src/a.ts', 'console.log'])
  })

  it('turns a local link into a file-link without the a', async () => {
    const doc = await parseMarkdown('[x](src/a.ts#L5)')
    expect(links(doc)[0]!.slice(1)).toEqual([{ path: 'src/a.ts', line: 5 }, 'x'])
    expect(tags(doc, 'a')).toEqual([])
  })

  it('keeps external links as a with target _blank', async () => {
    const doc = await parseMarkdown('[x](https://e.com)')
    expect(links(doc)).toEqual([])
    expect(tags(doc, 'a')[0]![1].target).toBe('_blank')
  })

  it('leaves footnote links alone', async () => {
    const doc = await parseMarkdown('Hi[^x]\n\n[^x]: see src/a.ts')
    expect(tags(doc, 'a').filter((a) => a[1].href?.startsWith('#')).length).toBeGreaterThan(0)
    expect(links(doc).map((l) => l[1].path)).toEqual(['src/a.ts'])
  })

  it('never makes a file-link from javascript:', async () => {
    expect(links(await parseMarkdown('[x](javascript:alert(1))'))).toEqual([])
  })

  it('handles a ~/ link (actual markdown-it behaviour)', async () => {
    const doc = await parseMarkdown('[x](~/x.md)')
    expect(links(doc)[0]?.[1]).toEqual({ path: '~/x.md' })
  })

  it('turns attachment paths into inline attachment-badge nodes, not inside code', async () => {
    const P = '/var/folders/x/T/piano-0b9f6f0e-1c2d-4e3f-8a4b-5c6d7e8f9a0b/shot.png'
    const doc = await parseMarkdown(`see ${P} here`)
    expect(tags(doc, 'attachment-badge').map((n) => n[1])).toEqual([{ path: P }])
    expect(tags(doc, 'file-link')).toEqual([])
    expect(JSON.stringify(doc.nodes)).toContain('see ')
    expect(tags(await parseMarkdown('`' + P + '`'), 'attachment-badge')).toEqual([])
  })

  describe('chat refs', () => {
    const refs = (doc: any) => tags(doc, 'chat-ref')
    it('turns a token in text into a chat-ref surviving security()', async () => {
      const doc = await parseMarkdown('see <#chat:abc-1> now')
      expect(refs(doc).map((r) => r.slice(1))).toEqual([[{ id: 'abc-1' }, '<#chat:abc-1>']])
    })
    it('turns a whole-token inline code into a chat-ref', async () => {
      expect(refs(await parseMarkdown('`<#chat:abc`'))).toHaveLength(0)
      expect(refs(await parseMarkdown('`<#chat:abc>`'))).toHaveLength(1)
    })
    it('skips fenced code, links and file links', async () => {
      expect(refs(await parseMarkdown('```\n<#chat:abc>\n```'))).toHaveLength(0)
      expect(refs(await parseMarkdown('[<#chat:abc>](https://e.com)'))).toHaveLength(0)
      expect(refs(await parseMarkdown('`x <#chat:abc>`'))).toHaveLength(0)
    })
  })

  describe('mentions', () => {
    const spans = (doc: any) => tags(doc, 'span').filter((n) => String(n[1]?.class).includes('text-primary'))
    it('wraps known mentions in a classed span that survives security(), not in code or links', async () => {
      setKnownMentions(['piano', 'my repo'])
      try {
        const doc = await parseMarkdown('ask @piano and @"My repo" `@piano` [@piano](https://e.com) @nope a@piano.com')
        expect(spans(doc).map((n) => n[2])).toEqual(['@piano', '@"My repo"'])
        expect(spans(await parseMarkdown('```\n@piano\n```'))).toHaveLength(0)
      } finally {
        setKnownMentions([])
      }
    })
    it('keeps the cache when the name set is unchanged (any order)', async () => {
      setKnownMentions(['a', 'B'])
      try {
        await parseMarkdown('hello @a')
        expect(setKnownMentions(['b', 'a'])).toBe(false)
        expect(peekMarkdown('hello @a')).toBeDefined()
        expect(setKnownMentions(['a'])).toBe(true)
        expect(peekMarkdown('hello @a')).toBeUndefined()
      } finally {
        setKnownMentions([])
      }
    })
  })
})

describe('mermaid', () => {
  const code = 'flowchart LR\n  A-->B'
  const fence = '```mermaid\n' + code + '\n```'
  const diagrams = (doc: { nodes: any[] }) => tags(doc, 'mermaid')

  it('wraps a mermaid fence, keeping the pre as the source fallback', async () => {
    const [d] = diagrams(await parseMarkdown(fence))
    expect(d![1]).toEqual({ code })
    expect(d![2][0]).toBe('pre')
  })

  it('wraps nested fences in lists and quotes', async () => {
    const nested = (p: string, rest: string) => p + fence.replaceAll('\n', '\n' + rest)
    const doc = await parseMarkdown(`${nested('- ', '  ')}\n\n${nested('> ', '> ')}`)
    expect(diagrams(doc).map((d) => d[1].code)).toEqual([code, code])
  })

  it('wraps once in a live parse that reuses earlier blocks', async () => {
    const live = createLiveParser()
    await parseLiveMarkdown(live, fence)
    const doc = await parseLiveMarkdown(live, fence + '\n\nmore')
    expect(diagrams(doc)).toHaveLength(1)
    expect(diagrams(doc)[0]![2][0]).toBe('pre')
  })

  it('leaves other languages alone', async () => {
    expect(diagrams(await parseMarkdown('```ts\nconst a = 1\n```'))).toEqual([])
  })
})
