// Loaded by piano via `pi -e`. Keep it import-free: a failed load makes pi exit and breaks every chat.
const MAX_LABELS = 30

const parseTargets = (raw: unknown): { id?: string; label?: string }[] => {
  try {
    const v = JSON.parse(String(raw))
    return Array.isArray(v) ? v.filter((t) => t && typeof t.label === 'string') : []
  } catch {
    return []
  }
}

const describeTargets = (targets: { label?: string }[]) =>
  targets.length ? targets.slice(0, MAX_LABELS).map((t) => t.label).join(', ') + (targets.length > MAX_LABELS ? ', …' : '') : ''

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], details: undefined, ...(isError ? { isError } : {}) })

export default function (pi: any) {
  const labels = describeTargets(parseTargets(process.env.PIANO_TARGETS))
  pi.registerTool({
    name: 'new_chat',
    label: 'New chat',
    description:
      'Start a new piano chat in another target (an agent, project folder, repo, or General) with a prompt. ' +
      'The owner must confirm; it does not wait for the new chat\'s result. ' +
      (labels ? `Starter targets: ${labels}. ` : '') +
      'Call with list:true to see the available targets.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Target label or id' },
        prompt: { type: 'string', description: 'First message for the new chat' },
        list: { type: 'boolean', description: 'List available targets instead of starting a chat' },
      },
      additionalProperties: false,
    },
    async execute(_id: string, params: { target?: string; prompt?: string; list?: boolean }, signal: AbortSignal | undefined, _u: unknown, ctx: any) {
      if (!ctx?.hasUI) return text('new_chat is only available in piano', true)
      const { target, prompt, list } = params ?? {}
      if (list || !target) {
        const raw = await ctx.ui.input('piano:targets', '', { signal })
        if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'declined by the owner', true)
        const l = parseTargets(raw)
        return text(l.length ? `Targets: ${l.map((t) => (t.id ? `${t.label} (${t.id})` : t.label)).join(', ')}` : 'No targets available')
      }
      if (!prompt?.trim()) return text('prompt is required', true)
      const raw = await ctx.ui.input('piano:new_chat', JSON.stringify({ target, prompt }), { signal })
      if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'declined by the owner', true)
      let res: any
      try {
        res = JSON.parse(String(raw))
      } catch {
        return text('unexpected response from piano', true)
      }
      if (res?.id) return text(`Started chat ${res.id} in ${target}`)
      const l = parseTargets(JSON.stringify(res?.targets))
      return text(`${res?.error ?? 'failed to start chat'}${l.length ? `. Targets: ${describeTargets(l)}` : ''}`, true)
    },
  })
}
