import { Effect } from 'effect'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { installedPiEntry, makeTrust, type PiTrustModule } from '../server/services/Trust'

const realEntry = (() => {
  try {
    return installedPiEntry(join(homedir(), '.pi/agent'))
  } catch {
    return ''
  }
})()
const real = realEntry && existsSync(realEntry)

// The installed pi's own code, but pointed at temp dirs: the real trust.json is never opened.
const loadReal = async (): Promise<PiTrustModule> => import(pathToFileURL(realEntry).href)

const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'piano-trust-')))
  const agentDir = join(root, 'agent')
  mkdirSync(agentDir, { recursive: true })
  const parent = join(root, 'repos')
  const proj = join(parent, 'proj')
  mkdirSync(join(proj, '.pi'), { recursive: true })
  writeFileSync(join(proj, '.pi/settings.json'), '{}')
  const t = makeTrust({ agentDir, load: loadReal, session: new Map() })
  const trustFile = () => JSON.parse(readFileSync(join(agentDir, 'trust.json'), 'utf8'))
  return { root, agentDir, parent, proj, t, trustFile }
}

describe.skipIf(!real)('trust (installed pi, temp agent dir)', () => {
  it('asks only when resources need trust and nothing is decided', async () => {
    const s = setup()
    const plain = join(s.root, 'plain')
    mkdirSync(plain)
    expect((await Effect.runPromise(s.t.check(plain))).required).toBe(false)
    const c = await Effect.runPromise(s.t.check(s.proj))
    expect(c.required).toBe(true)
    expect(c.prompt).toContain(`Trust project folder?\n${s.proj}`)
    expect(c.options.map((o) => o.label)).toEqual([
      'Trust',
      `Trust parent folder (${s.parent})`,
      'Trust (this session only)',
      'Do not trust',
      'Do not trust (this session only)',
    ])
  })

  it('a saved decision on a parent counts', async () => {
    const s = setup()
    writeFileSync(join(s.agentDir, 'trust.json'), JSON.stringify({ [s.parent]: true }))
    expect((await Effect.runPromise(s.t.check(s.proj))).required).toBe(false)
  })

  it('defaultProjectTrust other than ask never asks', async () => {
    const s = setup()
    writeFileSync(join(s.agentDir, 'settings.json'), JSON.stringify({ defaultProjectTrust: 'always' }))
    expect((await Effect.runPromise(s.t.check(s.proj))).required).toBe(false)
  })

  it('trust_parent writes the parent and clears the child key', async () => {
    const s = setup()
    writeFileSync(join(s.agentDir, 'trust.json'), JSON.stringify({ [s.proj]: false }))
    await Effect.runPromise(s.t.choose(s.proj, 'trust_parent'))
    expect(s.trustFile()).toEqual({ [s.parent]: true })
  })

  it('trust / deny are saved and stop the question', async () => {
    const s = setup()
    await Effect.runPromise(s.t.choose(s.proj, 'deny'))
    expect(s.trustFile()).toEqual({ [s.proj]: false })
    expect((await Effect.runPromise(s.t.check(s.proj))).required).toBe(false)
  })

  it('session-only choices write nothing and map to spawn flags', async () => {
    const s = setup()
    await Effect.runPromise(s.t.choose(s.proj, 'trust_session'))
    expect(existsSync(join(s.agentDir, 'trust.json'))).toBe(false)
    expect(s.t.approveFlag(s.proj)).toBe('--approve')
    expect((await Effect.runPromise(s.t.check(s.proj))).required).toBe(false)
    await Effect.runPromise(s.t.choose(s.proj, 'deny_session'))
    expect(s.t.approveFlag(s.proj)).toBe('--no-approve')
    expect(s.t.approveFlag(dirname(s.proj))).toBeUndefined()
  })
})
