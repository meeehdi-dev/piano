import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
  existsSync,
  lstatSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../server/services/Db'
import {
  Abort,
  apply,
  dryRun,
  pathsFor,
  rewriteSession,
  rollback,
  type Env,
  type TrustStore,
} from '../scripts/migrate-devops'

// Every path lives under a temp HOME; the real HOME, ~/code/ops, ~/.pi and ~/.piano are never touched.
const walk = (root: string, rel = ''): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const n of readdirSync(join(root, rel)).sort()) {
    const r = rel ? `${rel}/${n}` : n
    const st = lstatSync(join(root, r))
    if (st.isDirectory()) Object.assign(out, walk(root, r))
    else out[r] = `${readFileSync(join(root, r)).toString('base64')}@${Math.floor(st.mtimeMs)}`
  }
  return out
}

const setup = (over: Partial<Env> = {}, opts: { noTable?: boolean } = {}) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'piano-mig-')))
  const p = pathsFor(home)
  const old = p.oldRepo
  mkdirSync(join(old, '.git'), { recursive: true })
  writeFileSync(join(old, 'README.md'), 'ops')
  mkdirSync(join(p.oldSessDir, 'sub-agent'), { recursive: true })
  const child = `${p.oldSessDir}/sub-agent/c1.jsonl`
  const header = (id: string) => `{"type":"session","id":"${id}","cwd":"${old}","parentSession":"/tmp/x.jsonl"}`
  const a = [
    header('a'),
    `{"type":"message","text":"ran in ${old} and \u2028 here"}`,
    `{"type":"x","sessionFile":"${child}","also":"${old}"}`,
    '',
  ].join('\n')
  const files = { 'a.jsonl': a, 'b.jsonl': header('b') + '\n', 'sub-agent/c1.jsonl': header('c1') + '\n' }
  for (const [rel, text] of Object.entries(files)) {
    const f = join(p.oldSessDir, rel)
    writeFileSync(f, text)
    utimesSync(f, 1_700_000_000, 1_700_000_000)
  }
  mkdirSync(p.piAgentDir, { recursive: true })
  const trustFile = join(p.piAgentDir, 'trust.json')
  writeFileSync(trustFile, JSON.stringify({ [old]: true }))
  mkdirSync(p.chatsDir, { recursive: true })
  writeFileSync(join(p.chatsDir, 'AGENTS.md'), 'scratch')
  const db = new DatabaseSync(p.sqlite)
  for (const m of MIGRATIONS) if (!(opts.noTable && /TABLE (IF NOT EXISTS )?agent\b/.test(m))) db.exec(m)
  db.close()

  const trust: TrustStore = {
    get: (k) => JSON.parse(readFileSync(trustFile, 'utf8'))[k] ?? null,
    setMany: (u) => {
      const t = JSON.parse(readFileSync(trustFile, 'utf8'))
      for (const { path, decision } of u) {
        if (decision === null) delete t[path]
        else t[path] = decision
      }
      writeFileSync(trustFile, JSON.stringify(t))
    },
  }
  const logs: string[] = []
  const env: Env = {
    paths: p,
    running: () => [],
    cwdHolders: () => [],
    trust,
    git: (_c, args) => (args[0] === 'status' ? '' : 'origin\tgit@github.com:meeehdi-dev/ops.git (fetch)\n'),
    statDev: (x) => statSync(x).dev,
    now: () => new Date('2026-12-09T10:00:00Z'),
    log: (l) => logs.push(l),
    expectRemote: 'meeehdi-dev/ops',
    ...over,
  }
  const agents = () => {
    const d = new DatabaseSync(p.sqlite)
    try {
      return d.prepare('SELECT * FROM agent').all()
    } catch {
      return []
    } finally {
      d.close()
    }
  }
  return { home, p, env, logs, a, agents, trustFile }
}

/** Everything the migration may touch, as one comparable snapshot (backups excluded). */
const snap = (s: ReturnType<typeof setup>) => ({
  ops: existsSync(s.p.oldRepo) ? walk(s.p.oldRepo) : null,
  sess: existsSync(s.p.oldSessDir) ? walk(s.p.oldSessDir) : null,
  newSess: existsSync(s.p.newSessDir),
  newRepo: existsSync(s.p.newRepo),
  trust: readFileSync(s.trustFile, 'utf8'),
  chats: walk(s.p.chatsDir),
  agents: s.agents(),
  backups: existsSync(s.p.backupRoot),
})

describe('migrate-devops', () => {
  it('rewrites only the exact tokens', () => {
    const o = { oldCwd: '/o', newCwd: '/n', oldDir: '/s/--o--', newDir: '/s/--n--' }
    const text = `{"cwd":"/o","x":"/o"}\n{"cwd":"/o","sessionFile":"/s/--o--/c.jsonl","y":"/s/--o--"}\n`
    const r = rewriteSession(Buffer.from(text), o)
    expect(r.out.toString()).toBe(
      `{"cwd":"/n","x":"/o"}\n{"cwd":"/o","sessionFile":"/s/--n--/c.jsonl","y":"/s/--o--"}\n`,
    )
    expect([r.cwd, r.ptr]).toEqual([1, 1])
  })

  it('dry run changes nothing', () => {
    const s = setup()
    const before = snap(s)
    const r = dryRun(s.env)
    expect(r.failures).toEqual([])
    expect(r.pending).toHaveLength(7)
    expect(snap(s)).toEqual(before)
    expect(s.logs.join('\n')).toContain('3 line-1 cwd rewrites')
  })

  it('apply rewrites only the tokens, keeps mtimes and U+2028 bytes', () => {
    const s = setup()
    const r = apply(s.env)
    expect(r.changed).toBe(true)
    const { p } = s
    const got = readFileSync(join(p.newSessDir, 'a.jsonl'), 'utf8')
    const want = s.a
      .replace(`"cwd":"${p.oldRepo}"`, `"cwd":"${p.newRepo}"`)
      .replace(`"sessionFile":"${p.oldSessDir}/`, `"sessionFile":"${p.newSessDir}/`)
    expect(got).toBe(want)
    expect(got).toContain('\u2028')
    expect(got).toContain(`ran in ${p.oldRepo}`) // other mentions untouched
    expect(readFileSync(join(p.newSessDir, 'sub-agent/c1.jsonl'), 'utf8')).toContain(`"cwd":"${p.newRepo}"`)
    expect(Math.floor(statSync(join(p.newSessDir, 'a.jsonl')).mtimeMs)).toBe(1_700_000_000_000)
    expect(existsSync(p.oldRepo)).toBe(false)
    expect(readFileSync(join(p.newRepo, 'README.md'), 'utf8')).toBe('ops')
    expect(existsSync(p.oldSessDir)).toBe(false)
    expect(existsSync(join(r.dir!, 'old-sessions/a.jsonl'))).toBe(true)
    expect(JSON.parse(readFileSync(s.trustFile, 'utf8'))).toEqual({ [p.newRepo]: true })
    expect(s.agents()).toMatchObject([{ name: 'devops', icon: 'server', cwd: p.newRepo }])
    expect(existsSync(join(p.chatsDir, 'AGENTS.md'))).toBe(false)
    expect(readFileSync(join(p.chatsDir, 'AGENTS.md.bak-2026-12-09'), 'utf8')).toBe('scratch')
    expect(existsSync(join(r.dir!, 'piano.sqlite'))).toBe(true)
    expect(existsSync(join(r.dir!, 'trust.json'))).toBe(true)
    expect(JSON.parse(readFileSync(join(r.dir!, 'manifest.json'), 'utf8')).steps.agent).toBeTruthy()
  })

  it('re-run does nothing', () => {
    const s = setup()
    apply(s.env)
    const before = snap(s)
    const dirs = readdirSync(s.p.backupRoot)
    expect(apply(s.env).changed).toBe(false)
    expect(dryRun(s.env).pending).toEqual([])
    expect(snap(s)).toEqual(before)
    expect(readdirSync(s.p.backupRoot)).toEqual(dirs)
  })

  it('rollback restores identical files', () => {
    const s = setup()
    const before = snap(s)
    const { dir } = apply(s.env)
    const undone = rollback(s.env, dir!)
    expect(undone).toHaveLength(7)
    expect(snap(s)).toEqual({ ...before, backups: true })
    expect(existsSync(s.p.newSessDir)).toBe(false)
    expect(readdirSync(join(s.home, '.Trash'))).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir!, 'manifest.json'), 'utf8')).rolledBack).toBe(true)
  })

  const aborts = (name: string, mk: () => ReturnType<typeof setup>, expectText: string) =>
    it(`precondition: ${name}`, () => {
      const s = mk()
      const before = snap(s)
      expect(() => apply(s.env)).toThrow(Abort)
      expect(() => apply(s.env)).toThrow(expectText)
      expect(snap(s)).toEqual(before)
      expect(dryRun(s.env).failures.join()).toContain(expectText)
    })

  aborts('piano or pi host running', () => setup({ running: () => ['123 host.mjs'] }), 'is running')
  aborts('process cwd under ops', () => setup({ cwdHolders: () => ['pid 9 (fish) in /x'] }), 'working folder')
  aborts(
    'lsof unusable',
    () =>
      setup({
        cwdHolders: () => {
          throw new Error('nope')
        },
      }),
    'cannot check',
  )
  aborts(
    'ops is a symlink',
    () => {
      const s = setup()
      const real = `${s.p.oldRepo}-real`
      require('node:fs').renameSync(s.p.oldRepo, real)
      require('node:fs').symlinkSync(real, s.p.oldRepo)
      return s
    },
    'not a real folder',
  )
  aborts(
    'devops folder exists',
    () => {
      const s = setup()
      mkdirSync(s.p.newRepo, { recursive: true })
      return s
    },
    'already exists',
  )
  aborts('different disks', () => setup({ statDev: (x) => (x.includes('code') ? 1 : 2) }), 'different disks')
  aborts(
    'new session folder exists',
    () => {
      const s = setup()
      mkdirSync(s.p.newSessDir, { recursive: true })
      return s
    },
    'already exists',
  )
  aborts('agent table missing', () => setup({}, { noTable: true }), 'agent table')
})
