/** SVG for a Mermaid source, or nothing (bad syntax, failed load, an image) so the source stays on screen. */
export async function renderMermaid(code: string, id: string): Promise<string | undefined> {
  try {
    const { default: mermaid } = await import('mermaid') // own chunk, loaded on the first diagram
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'auto' })
    const { svg } = await mermaid.render(id, code)
    // images in markdown are links here; a diagram must not fetch one either
    if (/<image[\s>]/.test(svg)) return
    return (
      svg
        // natural width, so a wide diagram scrolls instead of shrinking
        .replace(/^(<svg[^>]*?) width="100%"([^>]*?max-width:\s*([\d.]+)px)/, '$1 width="$3"$2')
        .replaceAll('<a href=', '<a target="_blank" rel="nofollow noopener noreferrer" href=')
    )
  } catch {
    return
  }
}
