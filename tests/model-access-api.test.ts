import { describe, expect, it } from 'vitest'
import { parsePut, publicAccess } from '../server/utils/modelAccessInput'

const TOKEN = 'sk-ant-oat01-' + 'AbC123_-xYz'.repeat(5)

describe('parsePut', () => {
  it('accepts the three shapes', () => {
    expect(parsePut({ kind: 'api_key', provider: 'openai', key: ' sk-x ' })).toEqual({ ok: true, value: { type: 'api_key', provider: 'openai', key: 'sk-x' } })
    expect(parsePut({ kind: 'claude_code', token: TOKEN }).ok).toBe(true)
    expect(parsePut({ modelId: 'm', thinkingLevel: 'low' })).toEqual({ ok: true, value: { type: 'model', modelId: 'm', thinkingLevel: 'low' } })
    expect(parsePut({ modelId: 'm' })).toMatchObject({ ok: true, value: { thinkingLevel: null } })
  })
  it('rejects bad input without echoing secrets', () => {
    for (const b of [null, 'x', {}, { kind: 'api_key', provider: 'evil', key: 'k' }, { kind: 'api_key', provider: 'openai', key: '' },
      { kind: 'api_key', provider: 'openai', key: 'a b' }, { kind: 'claude_code', token: 'sk-ant-api03-nope' }, { kind: 'claude_code', token: 5 },
      { modelId: '' }, { modelId: 'm', thinkingLevel: 'ludicrous' }, { kind: 'other', modelId: 'm' }]) {
      const r = parsePut(b)
      expect(r.ok).toBe(false)
    }
    const r = parsePut({ kind: 'claude_code', token: 'sk-ant-api03-SECRETVALUE' })
    expect(JSON.stringify(r)).not.toContain('SECRETVALUE')
  })
})

describe('publicAccess', () => {
  it('never carries a secret', () => {
    const out = publicAccess({ kind: 'api_key', provider: 'openai', modelId: 'm', thinkingLevel: null, updatedAt: 5, secret: 'sk-leak', secretEnc: 'x' } as never)
    expect(Object.keys(out).sort()).toEqual(['connectedAt', 'kind', 'modelId', 'provider', 'thinkingLevel', 'updatedAt'])
    expect(JSON.stringify(out)).not.toContain('leak')
  })
})
