// One-off V2 migration (PLAN.md "V2", slice S4): legacy projects/agents -> project_folder / pi agent files.
//   node scripts/migrate-v2.ts                       dry run (default, changes nothing)
//   node scripts/migrate-v2.ts --apply               run it
//   node scripts/migrate-v2.ts --rollback <backupDir> [--force]  (agent files edited since are kept unless --force)
// What it does: project_repo -> project_folder rows (existing rows win), agent rows -> <agentDir>/agents/<name>.md,
// `mode: subagent` into planner/builder/explorer/reviewer, agent order -> agent_order.
// Backs up piano.sqlite and every agent file it touches; refuses when a target agent file already exists.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { spliceFrontmatter } from '../server/utils/frontmatter.ts'

export interface Paths {
  home: string
  dataDir: string
  sqlite: string
  chatsDir: string
  agentsDir: string
  backupRoot: string
}

export const pathsFor = (home: string, dataDir = join(home, '.piano'), agentDir = join(home, '.pi/agent')): Paths => ({
  home,
  dataDir,
  sqlite: join(dataDir, 'piano.sqlite'),
  chatsDir: join(dataDir, 'chats'),
  agentsDir: join(agentDir, 'agents'),
  backupRoot: join(dataDir, 'backups'),
})

export interface Env {
  paths: Paths
  /** Descriptions of running piano server / pi host processes. */
  running: () => string[]
  /** Is `dir` a git top-level? */
  isGit: (dir: string) => boolean
  now: () => Date
  log: (line: string) => void
}

export class Abort extends Error {
  failures: string[]
  constructor(failures: string[]) {
    super(failures.join('\n'))
    this.failures = failures
  }
}

export const SUBAGENTS = ['planner', 'builder', 'explorer', 'reviewer']
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

interface Plan {
  folders: Array<{ path: string; name: string; icon: string | null; git: number }>
  skippedFolders: string[]
  agents: Array<{ name: string; file: string; text: string }>
  order: string[]
  splices: Array<{ name: string; file: string; text: string }>
  notes: string[]
}

interface Manifest {
  version: 1
  createdAt: string
  paths: Paths
  createdFiles: string[]
  modifiedFiles: string[]
  folders: string[]
  order: string[]
  /** sha256 of each agent file as written; rollback leaves files edited since (unless --force). */
  hashes: Record<string, string>
  rolledBack?: boolean
}

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const exists = (p: string) => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}
const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory()
  } catch {
    return false
  }
}
const writeAtomic = (file: string, data: string) => {
  const t = `${file}.tmp-${process.pid}`
  writeFileSync(t, data)
  renameSync(t, file)
}
const short = (p: string, home: string) => (p === home || p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p)
const readManifest = (dir: string): Manifest | undefined => {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest
  } catch {
    return undefined
  }
}
const saveManifest = (dir: string, m: Manifest) =>
  writeAtomic(join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n')

const openRO = (p: Paths) => new DatabaseSync(p.sqlite, { readOnly: true })
const hasTable = (db: DatabaseSync, t: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)

/** Reads the DB and the agent folder; builds everything `apply` would write. Writes nothing. */
export const plan = (env: Env): Plan => {
  const p = env.paths
  const out: Plan = { folders: [], skippedFolders: [], agents: [], order: [], splices: [], notes: [] }
  const db = openRO(p)
  try {
    for (const t of ['project', 'project_repo', 'agent', 'general_agent', 'project_folder', 'agent_order']) {
      if (!hasTable(db, t)) throw new Abort([`table ${t} is missing in ${p.sqlite}; start the V2 piano once first`])
    }
    const have = new Set(
      (db.prepare('SELECT path FROM project_folder').all() as Array<{ path: string }>).map((r) => r.path),
    )
    const repos = db
      .prepare(`SELECT p.name AS project, p.icon AS icon, r.path AS path,
        (SELECT COUNT(*) FROM project_repo x WHERE x.project_id = p.id) AS n
      FROM project p JOIN project_repo r ON r.project_id = p.id
      ORDER BY p.position IS NULL, p.position, p.created_at, r.position IS NULL, r.position, r.path`)
      .all() as Array<{ project: string; icon: string | null; path: string; n: number }>
    for (const r of repos) {
      if (!isDir(r.path)) {
        out.skippedFolders.push(`${r.path} (folder missing)`)
        continue
      }
      const path = realpathSync(r.path)
      if (have.has(path) || out.folders.some((f) => f.path === path)) {
        out.skippedFolders.push(`${path} (already a project)`)
        continue
      }
      out.folders.push({
        path,
        name: r.n > 1 ? `${r.project}/${basename(path)}` : r.project,
        icon: r.icon,
        git: env.isGit(path) ? 1 : 0,
      })
    }

    const legacy = db
      .prepare('SELECT name, icon, cwd FROM agent ORDER BY position IS NULL, position, created_at, name')
      .all() as Array<{ name: string; icon: string | null; cwd: string }>
    const g = db.prepare('SELECT name, icon FROM general_agent WHERE id = 1').get() as
      | { name: string | null; icon: string | null }
      | undefined
    // The Chats folder agent is "general", even if the row says otherwise.
    const rows = legacy.map((a) => (a.cwd === p.chatsDir ? { ...a, name: 'general' } : a))
    if (!rows.some((a) => a.cwd === p.chatsDir) && g)
      rows.push({ name: g.name || 'general', icon: g.icon, cwd: p.chatsDir })
    const orderHave = new Set(
      (db.prepare('SELECT name FROM agent_order').all() as Array<{ name: string }>).map((r) => r.name),
    )
    for (const a of rows) {
      const name = (a.cwd === p.chatsDir ? 'general' : a.name).trim().toLowerCase()
      if (!NAME.test(name)) throw new Abort([`agent name "${a.name}" is not a valid file name`])
      if (out.agents.some((x) => x.name === name)) continue
      const file = join(p.agentsDir, `${name}.md`)
      const text = spliceFrontmatter(
        '',
        {
          name,
          description: `Piano agent for ${short(a.cwd, p.home)}`,
          mode: 'primary',
          ...(a.icon ? { icon: a.icon } : {}),
          cwd: a.cwd,
        },
        '',
      )
      out.agents.push({ name, file, text })
      if (!orderHave.has(name)) out.order.push(name)
    }
    for (const name of SUBAGENTS) {
      const file = join(p.agentsDir, `${name}.md`)
      if (!exists(file)) {
        out.notes.push(`${file} not found, skipped`)
        continue
      }
      const cur = readFileSync(file, 'utf8')
      const text = spliceFrontmatter(cur, { mode: 'subagent' })
      if (text === cur) {
        out.notes.push(`${file} already has mode: subagent`)
        continue
      }
      out.splices.push({ name, file, text })
    }
  } finally {
    db.close()
  }
  return out
}

export const preconditions = (env: Env, pl: Plan): string[] => {
  const fails: string[] = []
  const run = env.running()
  if (run.length) fails.push(`piano server / pi host is running: ${run.join(', ')}`)
  for (const a of pl.agents) if (exists(a.file)) fails.push(`${a.file} already exists (refusing to overwrite)`)
  return fails
}

const backupName = (d: Date) => `v2-${d.toISOString().replace(/[:.]/g, '-')}`

const describe = (env: Env, pl: Plan) => {
  const log = env.log
  log(`project_folder: insert ${pl.folders.length}`)
  for (const f of pl.folders) log(`  ${f.path}  name=${f.name}  icon=${f.icon ?? '-'}  git=${f.git}`)
  for (const s of pl.skippedFolders) log(`  skip ${s}`)
  log(`agent files: create ${pl.agents.length}`)
  for (const a of pl.agents) log(`  ${a.file}\n${a.text.replace(/^/gm, '    | ')}`)
  log(`subagents: add "mode: subagent" to ${pl.splices.length}`)
  for (const s of pl.splices) log(`  ${s.file}`)
  for (const n of pl.notes) log(`  note: ${n}`)
  log(`agent_order: insert ${pl.order.length} (${pl.order.join(', ') || '-'})`)
}

/** Prints what `apply` would do. Writes nothing. */
export const dryRun = (env: Env): { plan: Plan; failures: string[] } => {
  env.log('DRY RUN (nothing is changed). Pass --apply to run.')
  const pl = plan(env)
  const failures = preconditions(env, pl)
  env.log(failures.length ? `Preconditions FAILED:\n  ${failures.join('\n  ')}` : 'Preconditions OK')
  describe(env, pl)
  env.log(
    `Would back up piano.sqlite and ${pl.splices.length} touched agent file(s) to ${join(env.paths.backupRoot, backupName(env.now()))}`,
  )
  return { plan: pl, failures }
}

export const verify = (env: Env, pl: Plan): string[] => {
  const bad: string[] = []
  for (const a of [...pl.agents, ...pl.splices])
    if (readFileSync(a.file, 'utf8') !== a.text) bad.push(`${a.file}: content differs from plan`)
  const db = openRO(env.paths)
  try {
    for (const f of pl.folders)
      if (!db.prepare('SELECT 1 FROM project_folder WHERE path = ?').get(f.path))
        bad.push(`project_folder row missing: ${f.path}`)
    for (const n of pl.order)
      if (!db.prepare('SELECT 1 FROM agent_order WHERE name = ?').get(n)) bad.push(`agent_order row missing: ${n}`)
  } finally {
    db.close()
  }
  return bad
}

export const apply = (env: Env): { dir: string } => {
  const p = env.paths
  const pl = plan(env)
  const failures = preconditions(env, pl)
  if (failures.length) throw new Abort(failures)
  const dir = join(p.backupRoot, backupName(env.now()))
  mkdirSync(join(dir, 'agents'), { recursive: true, mode: 0o700 })
  const m: Manifest = {
    version: 1,
    createdAt: env.now().toISOString(),
    paths: p,
    createdFiles: pl.agents.map((a) => a.file),
    modifiedFiles: pl.splices.map((s) => s.file),
    folders: pl.folders.map((f) => f.path),
    order: pl.order,
    hashes: Object.fromEntries([...pl.agents, ...pl.splices].map((a) => [a.file, sha(a.text)])),
  }
  const rdb = new DatabaseSync(p.sqlite)
  try {
    rdb.prepare('VACUUM INTO ?').run(join(dir, 'piano.sqlite'))
  } finally {
    rdb.close()
  }
  for (const s of pl.splices) copyFileSync(s.file, join(dir, 'agents', `${s.name}.md`))
  saveManifest(dir, m) // before the first change, so rollback knows every intended write
  env.log(`backup: ${dir}`)

  mkdirSync(p.agentsDir, { recursive: true })
  const db = new DatabaseSync(p.sqlite)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('BEGIN')
    try {
      const base = (
        db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM project_folder').get() as { n: number }
      ).n
      const ins = db.prepare('INSERT INTO project_folder (path, name, icon, position, git) VALUES (?, ?, ?, ?, ?)')
      pl.folders.forEach((f, i) => ins.run(f.path, f.name, f.icon, base + i, f.git))
      const obase = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM agent_order').get() as { n: number })
        .n
      const oins = db.prepare('INSERT INTO agent_order (name, position) VALUES (?, ?)')
      pl.order.forEach((n, i) => oins.run(n, obase + i))
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  } finally {
    db.close()
  }
  env.log(`done: ${pl.folders.length} project_folder, ${pl.order.length} agent_order rows`)
  for (const a of pl.agents) {
    writeAtomic(a.file, a.text)
    env.log(`created ${a.file}`)
  }
  for (const s of pl.splices) {
    writeAtomic(s.file, s.text)
    env.log(`spliced ${s.file}`)
  }
  const bad = verify(env, pl)
  if (bad.length)
    throw new Abort(['verification failed:', ...bad.map((b) => `  ${b}`), `backup: ${dir} (use --rollback)`])
  env.log(`Verified. Backup kept at ${dir}`)
  return { dir }
}

export const rollback = (env: Env, dir: string, force = false): void => {
  const m = readManifest(dir)
  if (!m) throw new Abort([`no manifest.json in ${dir}`])
  if (m.rolledBack) throw new Abort([`${dir} is already rolled back`])
  const run = env.running()
  if (run.length) throw new Abort([`piano server / pi host is running: ${run.join(', ')}`])
  const p = m.paths
  const kept: string[] = []
  // unchanged since we wrote it (or never written): safe to touch
  const edited = (f: string, ok: string[] = []) => {
    if (force || !exists(f)) return false
    const h = sha(readFileSync(f))
    return h !== m.hashes?.[f] && !ok.includes(h)
  }
  for (const f of m.modifiedFiles) {
    const b = join(dir, 'agents', basename(f))
    if (existsSync(b) && edited(f, [sha(readFileSync(b))])) {
      kept.push(f)
      continue
    }
    if (existsSync(b)) {
      copyFileSync(b, `${f}.tmp-${process.pid}`)
      renameSync(`${f}.tmp-${process.pid}`, f)
      env.log(`restored ${f}`)
    }
  }
  for (const f of m.createdFiles) {
    if (edited(f)) {
      kept.push(f)
      continue
    }
    if (exists(f)) {
      rmSync(f)
      env.log(`removed ${f}`)
    }
  }
  const db = new DatabaseSync(p.sqlite)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    for (const path of m.folders) db.prepare('DELETE FROM project_folder WHERE path = ?').run(path)
    for (const n of m.order) db.prepare('DELETE FROM agent_order WHERE name = ?').run(n)
  } finally {
    db.close()
  }
  m.rolledBack = true
  saveManifest(dir, m)
  for (const f of kept) env.log(`kept ${f}: changed since the migration (use --force to overwrite)`)
  env.log(kept.length ? 'Rolled back, except the files above.' : 'Rolled back.')
}

// ---------- CLI ----------

const out = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20 })
  if (r.error) throw r.error
  return r
}

export const realEnv = (home: string): Env => ({
  paths: pathsFor(home, process.env.DATA_DIR || undefined, process.env.PI_CODING_AGENT_DIR || undefined),
  running: () => {
    const found: string[] = []
    for (const pat of ['pi-host/host\\.mjs', '\\.output/server/index\\.mjs', 'nuxt(\\.mjs)? dev']) {
      const r = out('pgrep', ['-fl', pat])
      if (r.status === 0) found.push(...r.stdout.trim().split('\n'))
    }
    return found
  },
  isGit: (dir) => {
    const r = out('git', ['-C', dir, 'rev-parse', '--show-toplevel'])
    return r.status === 0 && realpathSync(r.stdout.trim()) === realpathSync(dir)
  },
  now: () => new Date(),
  log: (l) => console.log(l),
})

export const main = async (argv: string[]): Promise<number> => {
  const env = realEnv(homedir())
  const ri = argv.indexOf('--rollback')
  try {
    if (ri >= 0) {
      const dir = argv[ri + 1]
      if (!dir) throw new Abort(['--rollback needs a backup folder'])
      rollback(env, dir, argv.includes('--force'))
    } else if (argv.includes('--apply')) apply(env)
    else return dryRun(env).failures.length ? 1 : 0
    return 0
  } catch (e) {
    console.error(e instanceof Abort ? `ABORTED:\n${e.failures.join('\n')}` : e)
    return 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = await main(process.argv.slice(2))
