import { Effect } from 'effect'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfigFrom } from '../server/services/Config'

describe('loadConfig', () => {
  it('defaults and expands ~', async () => {
    const c = await Effect.runPromise(loadConfigFrom({}))
    expect(c.dataDir).toBe(join(homedir(), '.piano'))
    expect(c.chatsCwd).toBe(join(homedir(), '.piano/chats'))
    expect(c.piBin).toBe(join(homedir(), '.pi/agent/bin/pi'))
    expect(c.hosts).toEqual(['mehdis-macbook-pro.tail32b098.ts.net'])
  })
  it('reads overrides', async () => {
    const c = await Effect.runPromise(
      loadConfigFrom({ PIANO_HOSTS: 'A.ts.net, b.ts.net', PIANO_OWNER: 'x@y', DATA_DIR: '/tmp/d' }),
    )
    expect(c).toMatchObject({ hosts: ['a.ts.net', 'b.ts.net'], owner: 'x@y', dataDir: '/tmp/d' })
  })
})
