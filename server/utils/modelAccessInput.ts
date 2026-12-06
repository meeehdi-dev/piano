export const PROVIDERS = ['anthropic', 'openai', 'openrouter'] as const
export const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
/** Cheap model per provider for the one validation completion. */
export const TEST_MODELS: Record<string, string> = {
  anthropic: 'claude-haiku-4-5',
  openai: 'gpt-4o-mini',
  openrouter: 'openai/gpt-4o-mini',
}
export const CLAUDE_TEST_MODEL = 'claude-haiku-4-5-20251001'

export type PutInput =
  | { type: 'api_key'; provider: (typeof PROVIDERS)[number]; key: string }
  | { type: 'claude_code'; token: string }
  | { type: 'model'; modelId: string; thinkingLevel: string | null }

export type Parsed = { ok: true; value: PutInput } | { ok: false; message: string }
const bad = (message: string): Parsed => ({ ok: false, message })

const TOKEN = /^sk-ant-oat01-[A-Za-z0-9_-]{20,500}$/

/** Boundary validation for PUT /api/model-access. Never echoes the secret in messages. */
export const parsePut = (body: unknown): Parsed => {
  if (!body || typeof body !== 'object') return bad('Send a JSON body')
  const b = body as Record<string, unknown>
  if (b.kind === 'api_key') {
    if (!PROVIDERS.includes(b.provider as never)) return bad('Choose Anthropic, OpenAI or OpenRouter')
    const key = typeof b.key === 'string' ? b.key.trim() : ''
    if (!key) return bad('Paste your API key')
    if (key.length > 500 || /\s/.test(key)) return bad('That does not look like an API key')
    return { ok: true, value: { type: 'api_key', provider: b.provider as never, key } }
  }
  if (b.kind === 'claude_code') {
    const token = typeof b.token === 'string' ? b.token.trim() : ''
    if (!token) return bad('Paste your token')
    if (!TOKEN.test(token)) return bad('That is not a Claude token. It starts with sk-ant-oat01-')
    return { ok: true, value: { type: 'claude_code', token } }
  }
  if (b.kind === undefined && typeof b.modelId === 'string') {
    const modelId = b.modelId.trim()
    if (!modelId || modelId.length > 200) return bad('Choose a model')
    const t = b.thinkingLevel ?? null
    if (t !== null && !THINKING.includes(t as never)) return bad('Unknown thinking level')
    return { ok: true, value: { type: 'model', modelId, thinkingLevel: t as string | null } }
  }
  return bad('Unknown request')
}

/** Metadata only: picks fields, so a secret can never leak through a spread. */
export const publicAccess = (a: { kind: string; plan?: string | null; provider: string | null; modelId: string | null; thinkingLevel: string | null; updatedAt: number }) => ({
  kind: a.kind,
  plan: a.plan ?? null,
  provider: a.provider,
  modelId: a.modelId,
  thinkingLevel: a.thinkingLevel,
  updatedAt: a.updatedAt,
})
