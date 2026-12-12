import { describe, expect, it } from 'vitest'
import { type AccessInput, checkAccess } from '../server/utils/access'

const H = 'mehdis-macbook-pro.tail32b098.ts.net'
const base: AccessInput = {
  remoteAddress: '127.0.0.1',
  host: H,
  login: 'me@github',
  method: 'GET',
  secFetchSite: undefined,
  origin: undefined,
  dev: false,
  owner: 'me@github',
  hosts: [H],
}
const ok = (o: Partial<AccessInput>) => checkAccess({ ...base, ...o }).ok
const post = { method: 'POST' }

describe('checkAccess', () => {
  it('allows the owner via serve', () => expect(ok({})).toBe(true))
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('loopback %s', (a) => expect(ok({ remoteAddress: a })).toBe(true))
  it.each(['100.64.0.1', '192.168.1.5', '::ffff:10.0.0.1', undefined])('rejects peer %s', (a) =>
    expect(ok({ remoteAddress: a })).toBe(false),
  )
  it('dev: no peer address behind the nuxt dev proxy, local host only', () => {
    expect(ok({ dev: true, remoteAddress: undefined, host: 'localhost:3000', login: undefined })).toBe(true)
    expect(ok({ dev: true, remoteAddress: undefined, host: 'evil.com', login: undefined })).toBe(false)
  })

  it('host must be allowed', () => {
    expect(ok({ host: 'evil.com' })).toBe(false)
    expect(ok({ host: undefined })).toBe(false)
    expect(ok({ host: H.toUpperCase() })).toBe(true)
    expect(ok({ host: 'localhost:3000' })).toBe(false) // prod
    expect(ok({ host: 'localhost:3000', login: undefined })).toBe(false)
  })

  it('login must equal owner', () => {
    expect(ok({ login: 'other@github' })).toBe(false)
    expect(ok({ login: undefined })).toBe(false)
    expect(ok({ login: '' })).toBe(false)
  })

  it('mutating methods need same-origin', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(ok({ method })).toBe(false)
      expect(ok({ method, secFetchSite: 'same-origin' })).toBe(true)
      expect(ok({ method, secFetchSite: 'none' })).toBe(true)
      expect(ok({ method, secFetchSite: 'cross-site' })).toBe(false)
      expect(ok({ method, secFetchSite: 'same-site' })).toBe(false)
    }
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(ok({ method, secFetchSite: 'cross-site' })).toBe(true)
  })
  it('falls back to Origin without Sec-Fetch-Site', () => {
    expect(ok({ ...post, origin: `https://${H}` })).toBe(true)
    expect(ok({ ...post, origin: 'https://evil.com' })).toBe(false)
    expect(ok({ ...post, origin: `http://${H}` })).toBe(false)
    expect(ok({ ...post, origin: 'null' })).toBe(false)
    expect(ok({ ...post, origin: 'garbage' })).toBe(false)
  })
  it('cross-site Sec-Fetch-Site wins over a matching Origin', () =>
    expect(ok({ ...post, secFetchSite: 'cross-site', origin: `https://${H}` })).toBe(false))

  describe('dev', () => {
    const dev = { dev: true, host: 'localhost:3000', login: undefined }
    it('allows localhost without the header', () => {
      expect(ok(dev)).toBe(true)
      expect(ok({ ...dev, host: '127.0.0.1:3000' })).toBe(true)
    })
    it('still checks a present login and the peer', () => {
      expect(ok({ ...dev, login: 'x@y' })).toBe(false)
      expect(ok({ ...dev, remoteAddress: '10.0.0.1' })).toBe(false)
    })
    it('non-local host still needs the header', () => expect(ok({ dev: true, login: undefined })).toBe(false))
    it('mutations from localhost origin', () => {
      expect(ok({ ...dev, ...post })).toBe(false)
      expect(ok({ ...dev, ...post, origin: 'http://localhost:3000' })).toBe(true)
      expect(ok({ ...dev, ...post, origin: 'http://evil.com' })).toBe(false)
      expect(ok({ ...dev, ...post, secFetchSite: 'same-origin' })).toBe(true)
    })
  })
})
