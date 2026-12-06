import { describe, expect, it } from 'vitest'
import { parseMarkdown, rehypeStreamFade, remarkPlain } from '../app/composables/useMarkdown'

const text = (value: string, offset: number) => ({ type: 'text', value, position: { start: { offset } } })

describe('rehypeStreamFade', () => {
  const run = (shown: number | undefined, fade: number) => {
    const tree: any = { type: 'root', children: [{ type: 'element', tagName: 'p', children: [text('old ', 0), text('half new', 4), text('new', 12)] }] }
    rehypeStreamFade()(tree, { data: { shown, fade } })
    return tree.children[0].children
  }
  it('wraps only text past shown and splits a partly-new node', () => {
    const c = run(8, 0)
    expect(c[0]).toMatchObject({ type: 'text', value: 'old ' })
    expect(c[1]).toMatchObject({ type: 'text', value: 'half' })
    expect(c[2]).toMatchObject({ tagName: 'span', properties: { className: ['sf-0'] }, children: [{ value: ' new' }] })
    expect(c[3]).toMatchObject({ tagName: 'span', children: [{ value: 'new' }] })
  })
  it('alternates the class and is a no-op without shown', () => {
    expect(run(8, 1)[2].properties.className).toEqual(['sf-1'])
    expect(run(undefined, 0).every((n: any) => n.type === 'text')).toBe(true)
  })
})

describe('remarkPlain', () => {
  it('turns html into text and images into links', () => {
    const tree: any = {
      type: 'root',
      children: [
        { type: 'html', value: '<script>alert(1)</script>' },
        { type: 'paragraph', children: [{ type: 'html', value: '<img onerror=x>' }, { type: 'image', url: 'http://a/b.png', alt: 'pic' }] },
      ],
    }
    remarkPlain()(tree)
    expect(tree.children[0]).toMatchObject({ type: 'paragraph', children: [{ type: 'text', value: '<script>alert(1)</script>' }] })
    expect(tree.children[1].children[0]).toMatchObject({ type: 'text', value: '<img onerror=x>' })
    expect(tree.children[1].children[1]).toMatchObject({ type: 'link', url: 'http://a/b.png', children: [{ value: 'pic' }] })
  })
})

describe('parseMarkdown', () => {
  it('serves finished text from the cache and never emits raw html elements', async () => {
    const body = 'hi <script>x</script>\n\n<img src=x onerror=y>\n\n![a](http://x/y.png)'
    const a = await parseMarkdown(body)
    expect(await parseMarkdown(body)).toBe(a)
    expect(JSON.stringify(a)).not.toMatch(/"(script|img)"/)
  })
  it('opens every link in a new tab', async () => {
    const s = JSON.stringify(await parseMarkdown('see [a](https://a.dev) and https://b.dev'))
    expect(s.match(/"target":"_blank"/g)?.length).toBe(2)
    expect(s).toMatch(/"rel":"noopener noreferrer"/)
  })
  it('turns reference-style images into links too', async () => {
    const tree = await parseMarkdown('![x][r]\n\n[r]: https://evil/t.png')
    expect(JSON.stringify(tree)).not.toMatch(/"img"/)
  })
})
