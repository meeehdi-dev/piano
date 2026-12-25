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
  targets.length
    ? targets
        .slice(0, MAX_LABELS)
        .map((t) => t.label)
        .join(', ') + (targets.length > MAX_LABELS ? ', …' : '')
    : ''

const text = (t: string, isError = false) => ({
  content: [{ type: 'text', text: t }],
  details: undefined,
  ...(isError ? { isError } : {}),
})

const errorWithTargets = (res: any, fallback: string) => {
  const l = parseTargets(JSON.stringify(res?.targets))
  return text(`${res?.error ?? fallback}${l.length ? `. Targets: ${describeTargets(l)}` : ''}`, true)
}

export default function (pi: any) {
  const labels = describeTargets(parseTargets(process.env.PIANO_TARGETS))
  pi.registerTool({
    name: 'new_chat',
    label: 'New chat',
    description:
      'Start a new piano chat in another target (an agent, project folder, or General) with a prompt. ' +
      "It starts the chat at once and does not wait for the new chat's result. Its replies arrive later as messages from send_chat. " +
      (labels ? `Starter targets: ${labels}. ` : '') +
      'Call list_targets to see the available targets.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Target label or id' },
        prompt: { type: 'string', description: 'First message for the new chat' },
      },
      additionalProperties: false,
    },
    async execute(
      _id: string,
      params: { target?: string; prompt?: string },
      signal: AbortSignal | undefined,
      _u: unknown,
      ctx: any,
    ) {
      if (!ctx?.hasUI) return text('new_chat is only available in piano', true)
      const { target, prompt } = params ?? {}
      if (!target) return text('target is required; call list_targets to see targets', true)
      if (!prompt?.trim()) return text('prompt is required', true)
      const raw = await ctx.ui.input('piano:new_chat', JSON.stringify({ target, prompt }), { signal })
      if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'no answer from piano', true)
      let res: any
      try {
        res = JSON.parse(String(raw))
      } catch {
        return text('unexpected response from piano', true)
      }
      if (res?.id)
        return text(
          `Started chat <#chat:${res.id}> in ${target}. It was told your chat id; its replies arrive as messages from send_chat. Use send_chat chat="${res.id}" to talk to it.`,
        )
      return errorWithTargets(res, 'failed to start chat')
    },
  })
  pi.registerTool({
    name: 'list_targets',
    label: 'List targets',
    description: 'List the targets (agents, project folders, General) where new_chat can start a chat.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute(_id: string, _params: unknown, signal: AbortSignal | undefined, _u: unknown, ctx: any) {
      if (!ctx?.hasUI) return text('list_targets is only available in piano', true)
      const raw = await ctx.ui.input('piano:targets', '', { signal })
      if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'declined by the owner', true)
      const l = parseTargets(raw)
      return text(
        l.length
          ? `Targets: ${l.map((t) => (t.id ? `${t.label} (${t.id})` : t.label)).join(', ')}`
          : 'No targets available',
      )
    },
  })
  pi.registerTool({
    name: 'list_chats',
    label: 'List chats',
    description:
      'List piano chats you can message with send_chat: at most 50, newest first. ' +
      'If you know the agent or project, pass target to list only its chats.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Target label or id (see list_targets); leave out for all chats' },
      },
      additionalProperties: false,
    },
    async execute(_id: string, params: { target?: string }, signal: AbortSignal | undefined, _u: unknown, ctx: any) {
      if (!ctx?.hasUI) return text('list_chats is only available in piano', true)
      const target = params?.target?.trim() ?? ''
      const raw = await ctx.ui.input('piano:chats', target, { signal })
      if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'no answer from piano', true)
      let l: any[] = []
      try {
        const v = JSON.parse(String(raw))
        if (Array.isArray(v)) l = v.filter((c) => c && typeof c.id === 'string')
        else if (typeof v?.error === 'string') return errorWithTargets(v, 'failed to list chats')
      } catch {}
      return text(
        l.length
          ? l
              .map((c) => `- <#chat:${c.id}> "${c.title}" in ${c.place} [${c.status}${c.active ? '' : ', closed'}]`)
              .join('\n')
          : target
            ? `No other chats in ${target}`
            : 'No chats available',
      )
    },
  })
  pi.registerTool({
    name: 'send_chat',
    label: 'Send chat',
    description:
      'Message another piano chat by id; delivery is immediate: an idle chat starts on it, a busy chat reads it at its next step. Replies arrive later as user messages starting with `[from <#chat:ID> …]`; answer those with send_chat. Chat ids appear as `<#chat:ID>`. Pass the ID (the token also works). Use list_chats to see chats.',
    promptGuidelines: [
      'Use send_chat only to ask or answer another chat; never reply to a send_chat message that needs no answer.',
      'Never send status reports (progress, done, acknowledgements) to the chat that started or messaged you, unless it asked for them.',
      'A send_chat result means the message reached the target. Never send it again because no reply came yet; replies can take minutes.',
      'Do not call send_chat in the same message as questionnaire, subagent or other long tool calls; send it alone first.',
    ],
    parameters: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: 'Id of the chat to message' },
        text: { type: 'string', description: 'Message to send' },
      },
      additionalProperties: false,
    },
    async execute(
      _id: string,
      params: { chat?: string; text?: string },
      signal: AbortSignal | undefined,
      _u: unknown,
      ctx: any,
    ) {
      if (!ctx?.hasUI) return text('send_chat is only available in piano', true)
      const { chat, text: msg } = params ?? {}
      if (!chat) return text('chat is required; call list_chats to see chats', true)
      if (!msg?.trim()) return text('text is required', true)
      const raw = await ctx.ui.input('piano:send_chat', JSON.stringify({ chat, text: msg }), { signal })
      if (raw === undefined) return text(signal?.aborted ? 'aborted' : 'declined by the owner', true)
      let res: any
      try {
        res = JSON.parse(String(raw))
      } catch {
        return text('unexpected response from piano', true)
      }
      if (!res?.ok) return text(res?.error ?? 'failed to send', true)
      const to = `<#chat:${chat.trim().replace(/^<#chat:(.*)>$/, '$1')}>`
      if (res.status === 'started')
        return text(
          `Sent to ${to}. It was idle and started on it now. Do not resend; its reply arrives as a send_chat message.`,
        )
      if (res.status === 'queued')
        return text(
          `Sent to ${to}. It is busy and reads it at its next step (${res.waiting} of your messages waiting). Do not resend.`,
        )
      return text(`Sent to ${to}`)
    },
  })
}
