import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../server/services/Db'
import { Abort, apply, dryRun, pathsFor, rollback, SUBAGENTS, type Env } from '../scripts/migrate-v2'

// Everything lives under a temp HOME; the real ~/.piano and ~/.pi are never touched.
const setup = (over: Partial<Env> = {}) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'piano-mig2-')))
  const p = pathsFor(home)
  mkdirSync(p.chatsDir, { recursive: true })
  mkdirSync(p.agentsDir, { recursive: true })
  const devops = join(p.dataDir, 'agents/devops')
  mkdirSync(devops, { recursive: true })
  for (const d of ['a', 'b1', 'b2']) mkdirSync(join(home, 'code', d), { recursive: true })
  const files: Record<string, string> = {}
  for (const n of SUBAGENTS) {
    files[n] = `---\nname: ${n}\ndescription: d\n# keep\ntools: read, bash\n---\n\nBody of ${n}\n`
    writeFileSync(join(p.agentsDir, `${n}.md`), files[n]!)
  }
  const db = new DatabaseSync(p.sqlite)
  for (const m of MIGRATIONS) db.exec(m)
  db.exec(`INSERT INTO project (id, name, icon, position) VALUES ('p1','Alpha','piano',0), ('p2','Beta',NULL,1);
    INSERT INTO project_repo VALUES ('p1','${join(home, 'code/a')}',0), ('p2','${join(home, 'code/b1')}',0), ('p2','${join(home, 'code/b2')}',1), ('p2','${join(home, 'code/gone')}',2);
    INSERT INTO agent (id,name,icon,cwd,position) VALUES ('g','general','globe','${p.chatsDir}',0), ('d','devops','server','${devops}',1);
    INSERT INTO general_agent VALUES (1,'general','globe')`)
  db.close()
  const logs: string[] = []
  const env: Env = {
    paths: p,
    running: () => [],
    isGit: (d) => d.endsWith('/a'),
    now: () => new Date('2026-12-12T10:00:00Z'),
    log: (l) => logs.push(l),
    ...over,
  }
  const q = (sql: string) => {
    const d = new DatabaseSync(p.sqlite)
    try {
      return d.prepare(sql).all()
    } finally {
      d.close()
    }
  }
  const tree = () =>
    Object.fromEntries(
      readdirSync(p.agentsDir)
        .sort()
        .map((f) => [f, readFileSync(join(p.agentsDir, f), 'utf8')]),
    )
  return { home, p, env, logs, files, q, tree, devops }
}

describe('migrate-v2', () => {
  it('dry run writes nothing and prints the plan', () => {
    const s = setup()
    const before = { t: s.tree(), f: s.q('SELECT * FROM project_folder'), o: s.q('SELECT * FROM agent_order') }
    const r = dryRun(s.env)
    expect(r.failures).toEqual([])
    expect(s.tree()).toEqual(before.t)
    expect(s.q('SELECT * FROM project_folder')).toEqual(before.f)
    expect(s.q('SELECT * FROM agent_order')).toEqual(before.o)
    expect(existsSync(s.p.backupRoot)).toBe(false)
    expect(s.logs.join('\n')).toContain('gone (folder missing)')
  })

  it('apply: folders, agent files, one-line splices, order', () => {
    const s = setup()
    const { dir } = apply(s.env)
    expect(s.q('SELECT path, name, icon, position, git FROM project_folder ORDER BY position')).toMatchObject([
      { path: join(s.home, 'code/a'), name: 'Alpha', icon: 'piano', position: 0, git: 1 },
      { path: join(s.home, 'code/b1'), name: 'Beta/b1', icon: null, position: 1, git: 0 },
      { path: join(s.home, 'code/b2'), name: 'Beta/b2', position: 2 },
    ])
    expect(s.q('SELECT name FROM agent_order ORDER BY position')).toEqual([{ name: 'general' }, { name: 'devops' }])
    const t = s.tree()
    expect(t['general.md']).toBe(
      `---\nname: general\ndescription: Piano agent for ~/.piano/chats\nmode: primary\nicon: globe\ncwd: ${s.p.chatsDir}\n---\n`,
    )
    expect(t['devops.md']).toContain(`cwd: ${s.devops}`)
    expect(t['devops.md']!.endsWith('---\n')).toBe(true) // empty body
    for (const n of SUBAGENTS)
      expect(t[`${n}.md`]).toBe(s.files[n]!.replace('tools: read, bash\n', 'tools: read, bash\nmode: subagent\n'))
    expect(existsSync(join(dir, 'piano.sqlite'))).toBe(true)
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true)
  })

  it('rollback restores the agent folder and the tables', () => {
    const s = setup()
    const before = s.tree()
    const { dir } = apply(s.env)
    rollback(s.env, dir)
    expect(s.tree()).toEqual(before)
    expect(s.q('SELECT * FROM project_folder')).toEqual([])
    expect(s.q('SELECT * FROM agent_order')).toEqual([])
    expect(() => rollback(s.env, dir)).toThrow(Abort)
  })

  it('rollback keeps agent files edited since the migration, unless --force', () => {
    const s = setup()
    const { dir } = apply(s.env)
    const mine = join(s.p.agentsDir, 'general.md')
    writeFileSync(mine, 'edited by me')
    rollback(s.env, dir)
    expect(readFileSync(mine, 'utf8')).toBe('edited by me')
    expect(s.tree()['devops.md']).toBeUndefined() // untouched ones are removed
    const t = setup()
    const r = apply(t.env)
    writeFileSync(join(t.p.agentsDir, 'general.md'), 'edited by me')
    rollback(t.env, r.dir, true)
    expect(existsSync(join(t.p.agentsDir, 'general.md'))).toBe(false)
  })

  it('refuses when a target agent file exists, changing nothing', () => {
    const s = setup()
    writeFileSync(join(s.p.agentsDir, 'general.md'), 'mine')
    const before = s.tree()
    expect(dryRun(s.env).failures.join()).toContain('general.md already exists')
    expect(() => apply(s.env)).toThrow(Abort)
    expect(s.tree()).toEqual(before)
    expect(s.q('SELECT * FROM project_folder')).toEqual([])
    expect(existsSync(s.p.backupRoot)).toBe(false)
  })

  it('refuses while piano is running', () => {
    const s = setup({ running: () => ['123 node host.mjs'] })
    expect(() => apply(s.env)).toThrow(/running/)
    expect(existsSync(s.p.backupRoot)).toBe(false)
  })
})
