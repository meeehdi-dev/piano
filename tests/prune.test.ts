import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makePrune } from '../server/services/Prune'

const DAY = 86_400_000
const age = (f: string, days: number) => {
  const t = (Date.now() - days * DAY) / 1000
  utimesSync(f, t, t)
}

const rig = (o: { busy?: Set<string>; active?: string[]; onActive?: () => void; enabled?: () => boolean } = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'piano-prune-')))
  const sessionsRoot = join(dir, 'sessions')
  const agentDir = join(dir, 'agent')
  const bin = join(dir, 'trash.sh')
  const bin2 = join(dir, 'bin')
  mkdirSync(bin2)
  writeFileSync(bin, `#!/bin/sh\nfor f in "$@"; do mv "$f" "${bin2}/$(basename "$f")"; done\n`)
  chmodSync(bin, 0o755)
  mkdirSync(join(agentDir, 'install/releases'), { recursive: true })
  const session = (sub: string, id: string, days: number) => {
    mkdirSync(join(sessionsRoot, sub), { recursive: true })
    const f = join(sessionsRoot, sub, `2026-01-01T00-00-00-000Z_${id}.jsonl`)
    writeFileSync(f, '{}\n')
    age(f, days)
    return f
  }
  const prune = makePrune({
    sessionsRoot,
    agentDir,
    trashBin: bin,
    enabled: o.enabled ?? (() => true),
    busy: (f) => o.busy?.has(f) ?? false,
    activeIds: async () => {
      o.onActive?.()
      return o.active ?? []
    },
    trustStore: async () => ({
      setMany: (u) => {
        const f = join(agentDir, 'trust.json')
        const data = JSON.parse(readFileSync(f, 'utf8'))
        for (const x of u) if (x.decision === null) delete data[x.path]
        writeFileSync(f, JSON.stringify(data))
      },
    }),
  })
  return { dir, agentDir, bin2, session, prune }
}

describe('prune switch', () => {
  it('disabled: touches nothing; the value is read on every run', async () => {
    let on = false
    const r = rig({ enabled: () => on })
    const old = r.session('--a--', 'old', 40)
    const empty = join(r.dir, 'sessions/--empty--')
    mkdirSync(empty)
    const trust = join(r.agentDir, 'trust.json')
    const dead = JSON.stringify({ [join(r.dir, 'nope')]: true })
    writeFileSync(trust, dead)
    const rel = join(r.agentDir, 'install/releases')
    mkdirSync(join(rel, '1.0.0'))
    mkdirSync(join(rel, '1.1.0'))
    const cv = join(r.agentDir, 'install/current-version')
    writeFileSync(cv, '1.1.0\n')
    age(cv, 10)

    expect(await r.prune.run()).toBeUndefined()
    expect(existsSync(old)).toBe(true)
    expect(existsSync(empty)).toBe(true)
    expect(readFileSync(trust, 'utf8')).toBe(dead)
    expect(readdirSync(rel).sort()).toEqual(['1.0.0', '1.1.0'])
    expect(readdirSync(r.bin2)).toEqual([])

    on = true
    expect(await r.prune.run()).toMatchObject({ sessions: 1, trust: 1, releases: 1 })
    expect(existsSync(old)).toBe(false)

    on = false
    const again = r.session('--a--', 'again', 40)
    expect(await r.prune.run()).toBeUndefined()
    expect(existsSync(again)).toBe(true)
  })
})

describe('prune sessions', () => {
  it('trashes old sessions, keeps new, busy and active, removes empty dirs', async () => {
    const busy = new Set<string>()
    const r = rig({ active: ['act'], busy })
    const old = r.session('--a--', 'old', 40)
    const fresh = r.session('--a--', 'new', 1)
    const act = r.session('--b--', 'act', 40)
    const bz = r.session('--c--', 'busy', 40)
    busy.add(bz)
    const s = await r.prune.run()
    expect(existsSync(old)).toBe(false)
    expect(s?.sessions).toBe(1)
    for (const f of [fresh, act, bz]) expect(existsSync(f)).toBe(true)
    expect(existsSync(join(r.dir, 'sessions/--a--'))).toBe(true)
  })

  it('removes dirs left empty, nested too', async () => {
    const r = rig()
    const f = r.session('--d--/sub', 'only', 40)
    await r.prune.run()
    expect(existsSync(f)).toBe(false)
    expect(existsSync(join(r.dir, 'sessions/--d--'))).toBe(false)
  })

  it('treats child dirs as part of the parent session', async () => {
    const r = rig({ active: ['act'] })
    const kid = (f: string, days: number) => {
      const d = f.slice(0, -'.jsonl'.length)
      mkdirSync(d, { recursive: true })
      const k = join(d, 'toolu_1-0.jsonl')
      writeFileSync(k, '{}\n')
      age(k, days)
      return d
    }
    const act = r.session('--a--', 'act', 40)
    const actKids = kid(act, 40)
    const fresh = r.session('--a--', 'new', 1)
    const freshKids = kid(fresh, 40)
    const old = r.session('--a--', 'old', 40)
    const oldKids = kid(old, 1)
    const orphanOld = join(r.dir, 'sessions/--a--/gone-old')
    mkdirSync(orphanOld)
    writeFileSync(join(orphanOld, 'k.jsonl'), '{}\n')
    age(join(orphanOld, 'k.jsonl'), 40)
    const orphanNew = join(r.dir, 'sessions/--a--/gone-new')
    mkdirSync(orphanNew)
    writeFileSync(join(orphanNew, 'k.jsonl'), '{}\n')
    age(join(orphanNew, 'k.jsonl'), 1)
    const s = await r.prune.run()
    expect(s?.sessions).toBe(1)
    for (const p of [act, actKids, fresh, freshKids, orphanNew]) expect(existsSync(p)).toBe(true)
    for (const p of [old, oldKids, orphanOld]) expect(existsSync(p)).toBe(false)
  })

  it('skips an unreadable cwd dir and still prunes the others', async () => {
    const r = rig()
    const bad = r.session('--bad--', 'x', 40)
    const good = r.session('--good--', 'y', 40)
    chmodSync(join(r.dir, 'sessions/--bad--'), 0)
    try {
      const s = await r.prune.run()
      expect(s?.sessions).toBe(1)
      expect(existsSync(good)).toBe(false)
    } finally {
      chmodSync(join(r.dir, 'sessions/--bad--'), 0o755)
    }
    expect(existsSync(bad)).toBe(true)
  })

  it('keeps a file whose mtime changes between scan and trash', async () => {
    let touch = () => {}
    const r = rig({ onActive: () => touch() })
    const f = r.session('--a--', 'x', 40)
    touch = () => age(f, 0)
    await r.prune.run()
    expect(existsSync(f)).toBe(true)
  })
})

describe('prune trust', () => {
  it('drops dead entries, keeps live ones', async () => {
    const r = rig()
    writeFileSync(join(r.agentDir, 'trust.json'), JSON.stringify({ [r.dir]: true, [join(r.dir, 'nope')]: false }))
    const s = await r.prune.run()
    expect(s?.trust).toBe(1)
    expect(JSON.parse(readFileSync(join(r.agentDir, 'trust.json'), 'utf8'))).toEqual({ [r.dir]: true })
  })
})

describe('prune releases', () => {
  const setup = (cvDays: number) => {
    const r = rig()
    const rel = join(r.agentDir, 'install/releases')
    mkdirSync(join(rel, '1.0.0'))
    mkdirSync(join(rel, '1.1.0'))
    const cv = join(r.agentDir, 'install/current-version')
    writeFileSync(cv, '1.1.0\n')
    age(cv, cvDays)
    return { r, rel }
  }
  it('keeps the current release, trashes the rest', async () => {
    const { r, rel } = setup(10)
    await r.prune.run()
    expect(readdirSync(rel)).toEqual(['1.1.0'])
  })
  it('does nothing when current-version is under 7 days old', async () => {
    const { r, rel } = setup(2)
    await r.prune.run()
    expect(readdirSync(rel).sort()).toEqual(['1.0.0', '1.1.0'])
  })
  it('does nothing when current-version is not a bare release name', async () => {
    const { r, rel } = setup(10)
    for (const v of ['1.1.0/', '../releases/1.1.0']) {
      writeFileSync(join(r.agentDir, 'install/current-version'), `${v}\n`)
      age(join(r.agentDir, 'install/current-version'), 10)
      await r.prune.run()
      expect(readdirSync(rel).sort()).toEqual(['1.0.0', '1.1.0'])
    }
  })
  it('does nothing when the current release is missing', async () => {
    const { r, rel } = setup(10)
    writeFileSync(join(r.agentDir, 'install/current-version'), '9.9.9\n')
    age(join(r.agentDir, 'install/current-version'), 10)
    await r.prune.run()
    expect(readdirSync(rel).sort()).toEqual(['1.0.0', '1.1.0'])
  })
})
