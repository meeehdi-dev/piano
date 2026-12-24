import { describe, expect, it } from 'vitest'
import { renderMermaid } from '../app/utils/mermaid'

describe('renderMermaid', () => {
  it('renders an SVG at its natural width, following the system theme', async () => {
    const svg = await renderMermaid('sequenceDiagram\n  A->>B: hi', 'm1')
    expect(svg).toMatch(/^<svg[^>]* id="m1"/)
    expect(svg).toMatch(/^<svg[^>]* width="\d+(\.\d+)?"/)
    expect(svg).toContain('role="img"')
    expect(svg).toContain('prefers-color-scheme:dark')
  })

  it('returns nothing on a syntax error', async () => {
    expect(await renderMermaid('flowchart LR\n  A--', 'm2')).toBeUndefined()
  })

  it('drops javascript: links, also when the diagram asks for loose mode', async () => {
    const svg = await renderMermaid(
      '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\n  A-->B\n  click A "javascript:alert(1)"',
      'm3',
    )
    expect(svg).toContain('<svg')
    expect(svg).not.toContain('javascript:')
  })

  it('opens diagram links in a new tab', async () => {
    const svg = await renderMermaid('flowchart LR\n  A-->B\n  click A "https://a.dev"', 'm4')
    expect(svg).toContain('<a target="_blank" rel="nofollow noopener noreferrer" href="https://a.dev"')
  })

  it('shows the source instead of loading an image', async () => {
    expect(await renderMermaid('flowchart LR\n  A@{ img: "https://a.dev/t.png", label: "x" }', 'm5')).toBeUndefined()
  })
})
