/** Option the model marked `recommended` for a questionnaire select dialog titled `(i/N) <prompt>`; undefined when nothing matches. */
export const recommendedFor = (args: unknown, title: string, options: string[]): string | undefined => {
  const qs = (args as { questions?: unknown } | null)?.questions
  const i = /^\((\d+)\/(\d+)\) /.exec(title)
  if (!i || !Array.isArray(qs) || Number(i[2]) !== qs.length) return
  const q = qs[Number(i[1]) - 1] as { prompt?: unknown; recommended?: unknown } | undefined
  if (typeof q?.prompt !== 'string' || typeof q.recommended !== 'string') return
  return title === `(${i[1]}/${i[2]}) ${q.prompt}` && q.recommended !== 'Other…' && options.includes(q.recommended) ? q.recommended : undefined
}
