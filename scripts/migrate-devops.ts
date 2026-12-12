// One-off: moves ~/code/ops to the piano agent folder ~/.piano/agents/devops (see /tmp plan, slice M1).
//   node scripts/migrate-devops.ts                       dry run (default, changes nothing)
//   node scripts/migrate-devops.ts --apply               run it
//   node scripts/migrate-devops.ts --rollback <backupDir>
// Only node:* modules, plus the installed pi's ProjectTrustStore (loaded at run time like server/services/Trust.ts).
// Every step takes its paths from `Env`, so tests run against a temp HOME. No symlink is left at the old path.
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'

export interface Paths {
  home: string
  oldRepo: string
  newRepo: string
  /** pi's `~/.pi/agent` (holds trust.json). */
  piAgentDir: string
  oldSessDir: string
  newSessDir: string
  dataDir: string
  sqlite: string
  chatsDir: string
  backupRoot: string
}

/** pi's session folder name for a cwd. */
export const sessDirName = (cwd: string) => `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`

export const pathsFor = (home: string): Paths => {
  const dataDir = join(home, '.piano')
  const piAgentDir = join(home, '.pi/agent')
  const oldRepo = join(home, 'code/ops')
  const newRepo = join(dataDir, 'agents/devops')
  return {
    home,
    oldRepo,
    newRepo,
    piAgentDir,
    dataDir,
    oldSessDir: join(piAgentDir, 'sessions', sessDirName(oldRepo)),
    newSessDir: join(piAgentDir, 'sessions', sessDirName(newRepo)),
    sqlite: join(dataDir, 'piano.sqlite'),
    chatsDir: join(dataDir, 'chats'),
    backupRoot: join(dataDir, 'backups'),
  }
}

export interface TrustStore {
  get(path: string): boolean | null
  setMany(updates: Array<{ path: string; decision: boolean | null }>): void
}

export interface Env {
  paths: Paths
  /** Descriptions of running piano server / pi host processes. */
  running: () => string[]
  /** Descriptions of processes whose working folder is `dir` or under it. Throws when it can't tell. */
  cwdHolders: (dir: string) => string[]
  trust: TrustStore
  git: (cwd: string, args: string[]) => string
  statDev: (path: string) => number
  now: () => Date
  log: (line: string) => void
  expectRemote: string
}

export class Abort extends Error {
  failures: string[]
  constructor(failures: string[]) {
    super(failures.join('\n'))
    this.failures = failures
  }
}

export const STEPS = ['backup', 'sessions', 'repo', 'trust', 'agent', 'general', 'old-sessions'] as const
type Step = (typeof STEPS)[number]

interface Manifest {
  version: 1
  createdAt: string
  paths: Paths
  steps: Partial<Record<Step, Record<string, unknown>>>
  rolledBack?: boolean
}

// ---------- small fs helpers ----------

const writeAtomic = (file: string, data: string | Buffer) => {
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, data)
  renameSync(tmp, file)
}
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const keepTimes = (from: string, to: string) => {
  const s = statSync(from)
  utimesSync(to, s.atimeMs / 1000, s.mtimeMs / 1000)
}
const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory()
  } catch {
    return false
  }
}
const exists = (p: string) => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/** Relative file paths under `root` (files only, sorted); refuses symlinks. */
const listFiles = (root: string, rel = ''): string[] => {
  const out: string[] = []
  for (const name of readdirSync(join(root, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name
    const st = lstatSync(join(root, r))
    if (st.isSymbolicLink()) throw new Error(`symlink in session tree: ${join(root, r)}`)
    if (st.isDirectory()) out.push(...listFiles(root, r))
    else out.push(r)
  }
  return out
}

// ---------- exact text-token rewrite ----------

export interface RewriteSpec {
  oldCwd: string
  newCwd: string
  oldDir: string
  newDir: string
}

const lat = (s: string) => Buffer.from(s, 'utf8').toString('latin1')
const swap = (s: string, from: string, to: string) => {
  const parts = s.split(from)
  return { s: parts.join(to), n: parts.length - 1 }
}

/**
 * Byte-exact: works on latin1 text so nothing is decoded or re-encoded (U+2028 etc. survive).
 * Line 1 only: `"cwd":"<old>"`. Any line: `"sessionFile":"<oldDir>/`.
 */
export const rewriteSession = (buf: Buffer, o: RewriteSpec): { out: Buffer; cwd: number; ptr: number } => {
  const text = buf.toString('latin1')
  const nl = text.indexOf('\n')
  const first = nl < 0 ? text : text.slice(0, nl)
  const c = swap(first, lat(`"cwd":"${o.oldCwd}"`), lat(`"cwd":"${o.newCwd}"`))
  const p = swap(
    c.s + (nl < 0 ? '' : text.slice(nl)),
    lat(`"sessionFile":"${o.oldDir}/`),
    lat(`"sessionFile":"${o.newDir}/`),
  )
  return { out: Buffer.from(p.s, 'latin1'), cwd: c.n, ptr: p.n }
}

const specOf = (p: Paths): RewriteSpec => ({
  oldCwd: p.oldRepo,
  newCwd: p.newRepo,
  oldDir: p.oldSessDir,
  newDir: p.newSessDir,
})
const count = (s: string, needle: string) => (needle ? s.split(needle).length - 1 : 0)

// ---------- state ----------

const readManifest = (dir: string): Manifest | undefined => {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest
  } catch {
    return undefined
  }
}
const saveManifest = (dir: string, m: Manifest) =>
  writeAtomic(join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n')

/** Newest devops backup that isn't rolled back; its manifest says which steps are done. */
const currentBackup = (p: Paths): { dir: string; manifest: Manifest } | undefined => {
  if (!isDir(p.backupRoot)) return undefined
  for (const name of readdirSync(p.backupRoot)
    .filter((n) => n.startsWith('devops-'))
    .sort()
    .reverse()) {
    const dir = join(p.backupRoot, name)
    const manifest = readManifest(dir)
    if (manifest && !manifest.rolledBack) return { dir, manifest }
  }
  return undefined
}

const pendingSteps = (m: Manifest | undefined) => STEPS.filter((s) => !m?.steps[s])

// ---------- preconditions ----------

const agentTable = (sqlite: string): string | undefined => {
  if (!existsSync(sqlite)) return `piano.sqlite not found at ${sqlite}; start piano once after AG1`
  const db = new DatabaseSync(sqlite, { readOnly: true })
  try {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='agent'").get()
    return t ? undefined : 'the agent table is missing in piano.sqlite; start piano once after AG1'
  } finally {
    db.close()
  }
}

const nearestExisting = (p: string): string => (exists(p) || dirname(p) === p ? p : nearestExisting(dirname(p)))

export const preconditions = (env: Env, pending: readonly Step[]): string[] => {
  const p = env.paths
  const fails: string[] = []
  const run = env.running()
  if (run.length) fails.push(`1. piano server / pi host is running: ${run.join(', ')}`)
  if (pending.includes('repo')) {
    try {
      const h = env.cwdHolders(p.oldRepo)
      if (h.length) fails.push(`2. processes have their working folder under ${p.oldRepo}: ${h.join(', ')}`)
    } catch (e) {
      fails.push(`2. cannot check working folders (lsof): ${(e as Error).message}`)
    }
    if (!exists(p.oldRepo)) fails.push(`3. ${p.oldRepo} does not exist`)
    else if (lstatSync(p.oldRepo).isSymbolicLink() || !isDir(p.oldRepo))
      fails.push(`3. ${p.oldRepo} is not a real folder (symlink or file)`)
    if (exists(p.newRepo)) fails.push(`3. ${p.newRepo} already exists`)
    if (exists(p.oldRepo) && env.statDev(p.oldRepo) !== env.statDev(nearestExisting(dirname(p.newRepo)))) {
      fails.push(`4. ${p.oldRepo} and ${p.newRepo} are on different disks (the move must be an atomic rename)`)
    }
  }
  if (pending.includes('sessions') && exists(p.newSessDir)) fails.push(`5. ${p.newSessDir} already exists`)
  if (
    pending.includes('old-sessions') &&
    exists(p.oldSessDir) &&
    env.statDev(p.oldSessDir) !== env.statDev(nearestExisting(p.backupRoot))
  ) {
    fails.push(`4. ${p.oldSessDir} and ${p.backupRoot} are on different disks`)
  }
  if (pending.includes('sessions') && !isDir(p.oldSessDir))
    fails.push(`5. old session folder ${p.oldSessDir} not found`)
  if (pending.includes('agent') || pending.includes('backup')) {
    const t = agentTable(p.sqlite)
    if (t) fails.push(`6. ${t}`)
  }
  return fails
}

// ---------- steps ----------

const stepBackup = (env: Env, dir: string): Record<string, unknown> => {
  const p = env.paths
  const trustFile = join(p.piAgentDir, 'trust.json')
  const hadTrust = existsSync(trustFile)
  if (hadTrust) {
    copyFileSync(trustFile, join(dir, 'trust.json'))
    keepTimes(trustFile, join(dir, 'trust.json'))
  }
  const db = new DatabaseSync(p.sqlite)
  try {
    db.prepare('VACUUM INTO ?').run(join(dir, 'piano.sqlite'))
  } finally {
    db.close()
  }
  const files = listFiles(p.oldSessDir).map((rel) => {
    const b = readFileSync(join(p.oldSessDir, rel))
    return { rel, size: b.length, sha256: sha256(b) }
  })
  writeAtomic(join(dir, 'sessions.json'), JSON.stringify(files, null, 2) + '\n')
  return { hadTrust, sessions: files.length }
}

const copyTree = (src: string, dst: string, spec: RewriteSpec, tally: { cwd: number; ptr: number }) => {
  mkdirSync(dst)
  for (const name of readdirSync(src).sort()) {
    const s = join(src, name),
      d = join(dst, name)
    const st = lstatSync(s)
    if (st.isSymbolicLink()) throw new Error(`symlink in session tree: ${s}`)
    if (st.isDirectory()) copyTree(s, d, spec, tally)
    else if (name.endsWith('.jsonl')) {
      const r = rewriteSession(readFileSync(s), spec)
      tally.cwd += r.cwd
      tally.ptr += r.ptr
      writeFileSync(d, r.out)
      keepTimes(s, d)
    } else {
      copyFileSync(s, d)
      keepTimes(s, d)
    }
  }
  keepTimes(src, dst)
}

const stepSessions = (env: Env): Record<string, unknown> => {
  const p = env.paths
  const tmp = `${p.newSessDir}.tmp`
  rmSync(tmp, { recursive: true, force: true })
  const tally = { cwd: 0, ptr: 0 }
  copyTree(p.oldSessDir, tmp, specOf(p), tally)
  renameSync(tmp, p.newSessDir)
  return { cwdRewrites: tally.cwd, pointerRewrites: tally.ptr }
}

const stepRepo = (env: Env): Record<string, unknown> => {
  const p = env.paths
  mkdirSync(dirname(p.newRepo), { recursive: true })
  renameSync(p.oldRepo, p.newRepo)
  return {}
}

const stepTrust = (env: Env): Record<string, unknown> => {
  const p = env.paths
  env.trust.setMany([
    { path: p.newRepo, decision: true },
    { path: p.oldRepo, decision: null },
  ])
  return {}
}

const stepAgent = (env: Env): Record<string, unknown> => {
  const p = env.paths
  const db = new DatabaseSync(p.sqlite)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    const row = db.prepare('SELECT id FROM agent WHERE cwd = ?').get(p.newRepo) as { id: string } | undefined
    if (row) return { id: row.id, existed: true }
    const id = randomUUID()
    const now = Date.now()
    db.prepare('INSERT INTO agent (id, name, icon, cwd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      'devops',
      'server',
      p.newRepo,
      now,
      now,
    )
    return { id }
  } finally {
    db.close()
  }
}

const stepGeneral = (env: Env): Record<string, unknown> => {
  const f = join(env.paths.chatsDir, 'AGENTS.md')
  if (!existsSync(f)) return { renamedTo: null }
  const bak = `${f}.bak-${env.now().toISOString().slice(0, 10)}`
  if (exists(bak)) throw new Error(`${bak} already exists`)
  renameSync(f, bak)
  return { renamedTo: bak }
}

const stepOldSessions = (env: Env, dir: string): Record<string, unknown> => {
  renameSync(env.paths.oldSessDir, join(dir, 'old-sessions'))
  return {}
}

// ---------- verify ----------

export const verify = (env: Env, dir: string): string[] => {
  const p = env.paths
  const bad: string[] = []
  const orig = join(dir, 'old-sessions')
  const o = specOf(p)
  const oldFiles = isDir(orig) ? listFiles(orig) : []
  const newFiles = isDir(p.newSessDir) ? listFiles(p.newSessDir) : []
  if (!oldFiles.length) bad.push('backup of the old sessions is missing')
  if (oldFiles.join('\n') !== newFiles.join('\n')) bad.push('file lists differ between backup and new session folder')
  const top = (fs: string[]) => fs.filter((f) => f.endsWith('.jsonl') && !f.includes('/')).length
  const child = (fs: string[]) => fs.filter((f) => f.endsWith('.jsonl') && f.includes('/')).length
  if (top(oldFiles) !== top(newFiles) || child(oldFiles) !== child(newFiles)) bad.push('session counts differ')
  const ids = (base: string, fs: string[]) =>
    fs
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => {
        try {
          return String(JSON.parse(readFileSync(join(base, f), 'latin1').split('\n')[0]!).id)
        } catch {
          return `?${f}`
        }
      })
      .sort()
      .join(',')
  if (ids(orig, oldFiles) !== ids(p.newSessDir, newFiles)) bad.push('session ids differ')

  for (const rel of newFiles) {
    const nb = readFileSync(join(p.newSessDir, rel)),
      ob = readFileSync(join(orig, rel))
    if (!rel.endsWith('.jsonl')) {
      if (!nb.equals(ob)) bad.push(`${rel}: changed`)
      continue
    }
    const nl = nb.toString('latin1').split('\n'),
      ol = ob.toString('latin1').split('\n')
    if (nl.length !== ol.length) {
      bad.push(`${rel}: line count changed`)
      continue
    }
    const parse = (l: string) => JSON.parse(Buffer.from(l, 'latin1').toString('utf8')) as Record<string, unknown>
    nl.forEach((l, i) => {
      if (l === '' && i === nl.length - 1) return
      let j: Record<string, unknown>
      try {
        j = parse(l)
      } catch {
        bad.push(`${rel}:${i + 1}: does not parse`)
        return
      }
      if (l !== ol[i]) {
        const want = rewriteSession(Buffer.from(ol[i]!, 'latin1'), o)
        // line 1 is rewritten on its own; later lines can only differ by the pointer token
        const exp = i === 0 ? want.out : rewriteSession(Buffer.from('\n' + ol[i], 'latin1'), o).out.subarray(1)
        if (!exp.equals(Buffer.from(l, 'latin1'))) bad.push(`${rel}:${i + 1}: differs by more than the exact tokens`)
      }
      if (i === 0) {
        const oc = parse(ol[0]!).cwd
        if (j.cwd !== (oc === p.oldRepo ? p.newRepo : oc)) bad.push(`${rel}: line-1 cwd is ${String(j.cwd)}`)
      }
    })
    if (count(nb.toString('latin1'), lat(`"sessionFile":"${p.oldSessDir}/`)))
      bad.push(`${rel}: old sessionFile pointer left`)
  }

  try {
    if (env.git(p.newRepo, ['status', '--porcelain']).trim()) bad.push('git status is not clean')
    if (!env.git(p.newRepo, ['remote', '-v']).includes(env.expectRemote))
      bad.push(`git remote does not show ${env.expectRemote}`)
  } catch (e) {
    bad.push(`git check failed: ${(e as Error).message}`)
  }
  if (exists(p.oldRepo)) bad.push(`${p.oldRepo} still exists`)
  if (exists(p.oldSessDir)) bad.push(`${p.oldSessDir} still exists`)
  if (env.trust.get(p.newRepo) !== true) bad.push('new folder is not trusted')
  if (env.trust.get(p.oldRepo) !== null) bad.push('old trust key still set')
  const db = new DatabaseSync(p.sqlite, { readOnly: true })
  try {
    const r = db.prepare('SELECT name, icon FROM agent WHERE cwd = ?').get(p.newRepo) as
      | { name: string; icon: string }
      | undefined
    if (r?.name !== 'devops' || r.icon !== 'server') bad.push('agent row missing or wrong')
  } finally {
    db.close()
  }
  if (exists(join(p.chatsDir, 'AGENTS.md'))) bad.push('General AGENTS.md still in place')
  return bad
}

// ---------- commands ----------

const backupName = (d: Date) => `devops-${d.toISOString().replace(/[:.]/g, '-')}`

/** Prints what `apply` would do. Writes nothing. */
export const dryRun = (env: Env): { pending: readonly Step[]; failures: string[] } => {
  const p = env.paths,
    log = env.log
  const cur = currentBackup(p)
  const pending = pendingSteps(cur?.manifest)
  log('DRY RUN (nothing is changed). Pass --apply to run.')
  if (!pending.length) {
    log(`Already migrated (backup ${cur!.dir}); nothing to do.`)
    return { pending, failures: [] }
  }
  if (cur) log(`Resuming backup ${cur.dir}; done: ${STEPS.filter((s) => cur.manifest.steps[s]).join(', ') || 'none'}`)
  const failures = preconditions(env, pending)
  log(failures.length ? `Preconditions FAILED:\n  ${failures.join('\n  ')}` : 'Preconditions OK')
  const dir = cur?.dir ?? join(p.backupRoot, `${backupName(env.now())}`)
  const plan: Record<Step, string> = {
    backup: `copy trust.json, VACUUM INTO piano.sqlite, hash the sessions -> ${dir}`,
    sessions: `copy ${p.oldSessDir} -> ${p.newSessDir} (exact line-1 cwd and sessionFile token rewrites, mtimes kept)`,
    repo: `rename ${p.oldRepo} -> ${p.newRepo} (no symlink left)`,
    trust: `trust ${p.newRepo}, remove the trust key ${p.oldRepo}`,
    agent: `insert agent row: devops, icon server, ${p.newRepo}`,
    general: `rename ${join(p.chatsDir, 'AGENTS.md')} -> AGENTS.md.bak-${env.now().toISOString().slice(0, 10)}`,
    'old-sessions': `move ${p.oldSessDir} -> ${join(dir, 'old-sessions')}`,
  }
  for (const s of pending) log(`  [${s}] ${plan[s]}`)
  if (pending.includes('sessions') && isDir(p.oldSessDir)) {
    let files = 0,
      cwd = 0,
      ptr = 0,
      oldRepoMentions = 0,
      leftoverDir = 0
    for (const rel of listFiles(p.oldSessDir).filter((f) => f.endsWith('.jsonl'))) {
      const r = rewriteSession(readFileSync(join(p.oldSessDir, rel)), specOf(p))
      const t = r.out.toString('latin1')
      files++
      cwd += r.cwd
      ptr += r.ptr
      oldRepoMentions += count(t, lat(p.oldRepo))
      leftoverDir += count(t, lat(p.oldSessDir))
    }
    log(`  sessions: ${files} .jsonl files, ${cwd} line-1 cwd rewrites, ${ptr} sessionFile rewrites`)
    log(
      `  left alone: ${oldRepoMentions} other mentions of ${p.oldRepo}; ${leftoverDir} other mentions of the old session folder${leftoverDir ? ' (CHECK: not an exact sessionFile pointer)' : ''}`,
    )
  }
  const herdr = join(p.home, '.config/herdr/session.json')
  const hn = existsSync(herdr) ? count(readFileSync(herdr, 'latin1'), lat(p.oldRepo)) : 0
  log(`Not edited: ${herdr} (${hn} mentions), mentions in plans/skills-picks.md, panes/habits using ${p.oldRepo}`)
  return { pending, failures }
}

export const apply = (env: Env): { changed: boolean; dir?: string; done: Step[] } => {
  const p = env.paths,
    log = env.log
  const cur = currentBackup(p)
  const pending = pendingSteps(cur?.manifest)
  if (!pending.length) {
    log(`Already migrated (backup ${cur!.dir}); nothing to do.`)
    return { changed: false, dir: cur!.dir, done: [] }
  }
  const failures = preconditions(env, pending)
  if (failures.length) throw new Abort(failures)
  const dir = cur?.dir ?? join(p.backupRoot, backupName(env.now()))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const manifest: Manifest = cur?.manifest ?? { version: 1, createdAt: env.now().toISOString(), paths: p, steps: {} }
  saveManifest(dir, manifest)
  const run: Record<Step, () => Record<string, unknown>> = {
    backup: () => stepBackup(env, dir),
    sessions: () => stepSessions(env),
    repo: () => stepRepo(env),
    trust: () => stepTrust(env),
    agent: () => stepAgent(env),
    general: () => stepGeneral(env),
    'old-sessions': () => stepOldSessions(env, dir),
  }
  for (const s of pending) {
    manifest.steps[s] = { at: env.now().toISOString(), ...run[s]() }
    saveManifest(dir, manifest)
    log(`done: ${s}`)
  }
  const bad = verify(env, dir)
  if (bad.length)
    throw new Abort(['verification failed:', ...bad.map((b) => `  ${b}`), `backup: ${dir} (use --rollback)`])
  log(`Verified. Backup kept at ${dir}`)
  return { changed: true, dir, done: [...pending] }
}

export const rollback = (env: Env, dir: string): Step[] => {
  const p = env.paths,
    log = env.log
  const manifest = readManifest(dir)
  if (!manifest) throw new Abort([`no manifest.json in ${dir}`])
  const fails: string[] = []
  const run = env.running()
  if (run.length) fails.push(`piano server / pi host is running: ${run.join(', ')}`)
  try {
    const h = env.cwdHolders(p.newRepo)
    if (h.length) fails.push(`processes have their working folder under ${p.newRepo}: ${h.join(', ')}`)
  } catch (e) {
    fails.push(`cannot check working folders (lsof): ${(e as Error).message}`)
  }
  if (fails.length) throw new Abort(fails)
  const undone: Step[] = []
  for (const s of [...STEPS].reverse()) {
    const info = manifest.steps[s]
    if (!info) continue
    if (s === 'old-sessions') {
      if (exists(join(dir, 'old-sessions')) && !exists(p.oldSessDir))
        renameSync(join(dir, 'old-sessions'), p.oldSessDir)
    } else if (s === 'general') {
      const bak = info.renamedTo as string | null
      if (bak && exists(bak) && !exists(join(p.chatsDir, 'AGENTS.md'))) renameSync(bak, join(p.chatsDir, 'AGENTS.md'))
    } else if (s === 'agent') {
      if (!info.existed) {
        const db = new DatabaseSync(p.sqlite)
        try {
          db.prepare('DELETE FROM agent WHERE id = ?').run(String(info.id))
        } finally {
          db.close()
        }
      }
    } else if (s === 'trust') {
      const f = join(p.piAgentDir, 'trust.json')
      const b = join(dir, 'trust.json')
      if (existsSync(b)) {
        copyFileSync(b, f)
        keepTimes(b, f)
      } else rmSync(f, { force: true })
    } else if (s === 'repo') {
      if (exists(p.newRepo) && !exists(p.oldRepo)) renameSync(p.newRepo, p.oldRepo)
    } else if (s === 'sessions') {
      if (exists(p.newSessDir)) {
        const trash = join(p.home, '.Trash')
        mkdirSync(trash, { recursive: true })
        renameSync(p.newSessDir, join(trash, `${basename(p.newSessDir)}-${env.now().getTime()}`))
      }
      rmSync(`${p.newSessDir}.tmp`, { recursive: true, force: true })
    }
    delete manifest.steps[s]
    saveManifest(dir, manifest)
    undone.push(s)
    log(`undone: ${s}`)
  }
  manifest.rolledBack = true
  saveManifest(dir, manifest)
  return undone
}

// ---------- CLI ----------

const out = (cmd: string, args: string[], cwd?: string) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd, maxBuffer: 64 << 20 })
  if (r.error) throw r.error
  return r
}

export const realEnv = (home: string, trust: TrustStore): Env => ({
  paths: pathsFor(home),
  running: () => {
    const found: string[] = []
    for (const pat of ['pi-host/host\\.mjs', '\\.output/server/index\\.mjs']) {
      const r = out('pgrep', ['-fl', pat])
      if (r.status === 0) found.push(...r.stdout.trim().split('\n'))
    }
    return found
  },
  cwdHolders: (dir) => {
    const r = out('lsof', ['-a', '-d', 'cwd', '-Fpcn'])
    if (!r.stdout) throw new Error(r.stderr || 'lsof printed nothing')
    const found: string[] = []
    let who = ''
    for (const l of r.stdout.split('\n')) {
      if (l[0] === 'p') who = `pid ${l.slice(1)}`
      else if (l[0] === 'c') who += ` (${l.slice(1)})`
      else if (l[0] === 'n' && (l.slice(1) === dir || l.slice(1).startsWith(dir + '/')))
        found.push(`${who} in ${l.slice(1)}`)
    }
    return found
  },
  trust,
  git: (cwd, args) => {
    const r = out('git', args, cwd)
    if (r.status !== 0) throw new Error(r.stderr)
    return r.stdout
  },
  statDev: (p) => statSync(p).dev,
  now: () => new Date(),
  log: (l) => console.log(l),
  expectRemote: 'meeehdi-dev/ops',
})

const loadTrust = async (agentDir: string): Promise<TrustStore> => {
  const v = readFileSync(join(agentDir, 'install', 'current-version'), 'utf8').trim()
  const entry = join(agentDir, 'install/releases', v, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')
  const pi = (await import(pathToFileURL(entry).href)) as { ProjectTrustStore: new (d: string) => TrustStore }
  return new pi.ProjectTrustStore(agentDir)
}

export const main = async (argv: string[]): Promise<number> => {
  const home = homedir()
  const ri = argv.indexOf('--rollback')
  try {
    if (argv.includes('--apply') || ri >= 0) {
      const dir = ri >= 0 ? argv[ri + 1] : undefined
      if (ri >= 0 && !dir) throw new Abort(['--rollback needs a backup folder'])
      const env = realEnv(home, await loadTrust(pathsFor(home).piAgentDir))
      if (dir) rollback(env, dir)
      else apply(env)
    } else {
      const noTrust: TrustStore = {
        get: () => null,
        setMany: () => {
          throw new Error('dry run')
        },
      }
      const r = dryRun(realEnv(home, noTrust))
      return r.failures.length ? 1 : 0
    }
    return 0
  } catch (e) {
    console.error(e instanceof Abort ? `ABORTED:\n${e.failures.join('\n')}` : e)
    return 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = await main(process.argv.slice(2))
