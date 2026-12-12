import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isUiFeature, matchRoute, NOISE_ROUTES, ROUTE_FEATURES, UI_FEATURES } from '../shared/utils/features'

describe('matchRoute', () => {
  it('matches params and distinguishes nested routes', () => {
    expect(matchRoute('DELETE', '/api/chats/abc')).toBe('chat.delete')
    expect(matchRoute('POST', '/api/chats/abc/worktree')).toBe('chat.worktree-open')
    expect(matchRoute('POST', '/api/chats')).toBe('chat.create')
  })
  it('ignores the query and the method case', () => {
    expect(matchRoute('post', '/api/chats/abc/abort?x=1')).toBe('chat.abort')
  })
  it('misses on wrong method, non-api paths, empty or extra segments', () => {
    expect(matchRoute('GET', '/api/chats/abc/abort')).toBeNull()
    expect(matchRoute('POST', '/chats/abc/abort')).toBeNull()
    expect(matchRoute('POST', '/api/chats//abort')).toBeNull()
    expect(matchRoute('POST', '/api/chats/abc/abort/x')).toBeNull()
  })
  it('misses noise routes', () => {
    expect(matchRoute('GET', '/api/chats')).toBeNull()
    expect(matchRoute('PATCH', '/api/chats/abc')).toBeNull()
    expect(matchRoute('GET', '/api/chats/abc/stream')).toBeNull()
    expect(matchRoute('GET', '/api/uploads?check=1')).toBeNull()
  })
})

describe('ids', () => {
  it('are unique across route and UI features', () => {
    const ids = [...ROUTE_FEATURES, ...UI_FEATURES].map((f) => f.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('isUiFeature is an allowlist', () => {
    expect(isUiFeature('chat.rename')).toBe(true)
    expect(isUiFeature('chat.abort')).toBe(false)
    expect(isUiFeature(42)).toBe(false)
  })
})

describe('coverage', () => {
  it('every server/api file is a route feature or noise', () => {
    const root = new URL('../server/api/', import.meta.url).pathname
    const known = new Set([...ROUTE_FEATURES, ...NOISE_ROUTES].map((r) => `${r.method} ${r.route}`))
    const missing: string[] = []
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      const m = /^(.*?)(?:\/?index)?\.(get|post|patch|put|delete)\.ts$/.exec(file)
      if (!m) continue
      const route = `/api${m[1] ? `/${m[1].replace(/\[(\w+)\]/g, ':$1')}` : ''}`
      const key = `${m[2]!.toUpperCase()} ${route}`
      if (!known.has(key)) missing.push(key)
    }
    expect(missing).toEqual([])
  })
})
