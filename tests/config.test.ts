import { Effect } from 'effect'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfigFrom } from '../server/services/Config'

describe('loadConfig', () => {
  it('defaults and expands ~', async () => {
    const c = await Effect.runPromise(
      loadConfigFrom({ PIANO_OWNER: 'owner@github', PIANO_HOSTS: 'host.example.ts.net' }),
    )
    expect(c.dataDir).toBe(join(homedir(), '.piano'))
    expect(c.chatsCwd).toBe(join(homedir(), '.piano/chats'))
    expect(c.piBin).toBe(join(homedir(), '.pi/agent/bin/pi'))
    expect(c.hosts).toEqual(['host.example.ts.net'])
  })
  it.each([
    { PIANO_HOSTS: 'h.ts.net' },
    { PIANO_OWNER: 'x@y' },
    { PIANO_OWNER: 'x@y', PIANO_HOSTS: ' ' },
    { PIANO_OWNER: 'x@y', PIANO_HOSTS: ',' },
  ])('requires PIANO_OWNER and PIANO_HOSTS %o', async (env) => {
    const e = await Effect.runPromise(Effect.flip(loadConfigFrom(env)))
    expect(e.message).toMatch(/^PIANO_(OWNER|HOSTS) is required; see \.env\.example$/)
  })
  it('reads overrides', async () => {
    const c = await Effect.runPromise(
      loadConfigFrom({ PIANO_HOSTS: 'A.ts.net, b.ts.net', PIANO_OWNER: 'x@y', DATA_DIR: '/tmp/d' }),
    )
    expect(c).toMatchObject({ hosts: ['a.ts.net', 'b.ts.net'], owner: 'x@y', dataDir: '/tmp/d' })
  })
})
