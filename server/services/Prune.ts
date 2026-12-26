import { Context, Effect, Layer } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Db } from './Db'
import { Pi } from './Pi'
import { PiConfig } from './PiConfig'
import { defaultAgentDir, loadInstalledPi } from './Trust'
import { defaultSessionsRoot } from '../utils/sessionFile'

const DAY = 86_400_000
const BATCH = 100

export interface PruneDeps {
  /** The owner's switch, read at the start of every run. */
  enabled: () => boolean
  sessionsRoot: string
  agentDir: string
  /** Defaults to macOS `/usr/bin/trash` (as Chats). */
  trashBin?: string
  /** A piano process has this session file open. */
  busy: (file: string) => boolean
  activeIds: () => Promise<string[]>
  /** pi's ProjectTrustStore (`setMany` with `decision: null` deletes a key). */
  trustStore: () => Promise<{ setMany(u: Array<{ path: string; decision: boolean | null }>): void }>
  now?: () => number
  firstMs?: number
  everyMs?: number
  sessionMaxAgeMs?: number
}

export interface PruneSummary {
  sessions: number
  dirs: number
  trust: number
  releases: number
}

const mtime = (f: string) => {
  try {
    return statSync(f).mtimeMs
  } catch {
    return undefined
  }
}

export const makePrune = (d: PruneDeps) => {
  const trashBin = d.trashBin ?? '/usr/bin/trash'
  const now = d.now ?? Date.now
  const trash = async (files: string[]) => {
    let n = 0
    for (let i = 0; i < files.length; i += BATCH) {
      const batch = files.slice(i, i + BATCH)
      await new Promise<void>((ok) =>
        execFile(trashBin, batch, { timeout: 60_000 }, (e) => {
          if (e) console.error('[piano] prune: trash failed:', e.message)
          else n += batch.length
          ok()
        }),
      )
    }
    return n
  }

  /** mtimes of every file under `dir` (recursive). */
  const filesUnder = (dir: string): number[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name)
      if (e.isDirectory()) return filesUnder(p)
      const m = e.isFile() ? mtime(p) : undefined
      return m === undefined ? [] : [m]
    })

  // Layout: sessions/<cwdDir>/<file>.jsonl; subagent children live in sibling dir sessions/<cwdDir>/<file>/.
  const sessions = async (s: PruneSummary) => {
    if (!existsSync(d.sessionsRoot)) return
    const cutoff = now() - (d.sessionMaxAgeMs ?? 30 * DAY)
    const active = new Set(await d.activeIds())
    const idOf = (f: string) => f.slice(f.lastIndexOf('_') + 1, -'.jsonl'.length)
    const cwdDirs = readdirSync(d.sessionsRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(d.sessionsRoot, e.name))
    const parents: string[] = []
    const dirs: string[] = []
    for (const cwdDir of cwdDirs) {
      try {
        const entries = readdirSync(cwdDir, { withFileTypes: true })
        const names = new Set(entries.map((e) => e.name))
        for (const e of entries) {
          const p = join(cwdDir, e.name)
          if (e.isFile() && e.name.endsWith('.jsonl')) {
            const m = mtime(p)
            // Re-stat last: a file touched since the scan (or opened since) is kept.
            if (m === undefined || m >= cutoff || active.has(idOf(p)) || d.busy(p) || mtime(p) !== m) continue
            parents.push(p)
            if (names.has(e.name.slice(0, -'.jsonl'.length))) dirs.push(p.slice(0, -'.jsonl'.length))
          } else if (e.isDirectory() && !names.has(`${e.name}.jsonl`)) {
            // Orphan children dir (parent gone): only when everything in it is old.
            const ms = filesUnder(p)
            if (ms.length && ms.every((m) => m < cutoff)) dirs.push(p)
          }
        }
      } catch (e) {
        console.error('[piano] prune: skipping', cwdDir, e instanceof Error ? e.message : e)
      }
    }
    s.sessions = await trash(parents)
    await trash(dirs)
    // rmdir only removes empty dirs.
    for (const dir of cwdDirs) {
      try {
        rmdirSync(dir)
        s.dirs++
      } catch {
        // not empty
      }
    }
  }

  const trust = async (s: PruneSummary) => {
    const file = join(d.agentDir, 'trust.json')
    if (!existsSync(file)) return
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
    const dead = Object.keys(data).filter((k) => !existsSync(k))
    if (!dead.length) return
    ;(await d.trustStore()).setMany(dead.map((path) => ({ path, decision: null })))
    s.trust = dead.length
  }

  const releases = async (s: PruneSummary) => {
    const cv = join(d.agentDir, 'install', 'current-version')
    const m = mtime(cv)
    if (m === undefined || now() - m < 7 * DAY) return
    const keep = readFileSync(cv, 'utf8').trim()
    const dir = join(d.agentDir, 'install', 'releases')
    const names = readdirSync(dir)
    if (!names.includes(keep)) return
    s.releases = await trash(names.filter((n) => n !== keep).map((n) => join(dir, n)))
  }

  let running = false
  const run = async (): Promise<PruneSummary | undefined> => {
    if (running || !d.enabled()) return undefined
    running = true
    const s: PruneSummary = { sessions: 0, dirs: 0, trust: 0, releases: 0 }
    try {
      for (const step of [sessions, trust, releases]) {
        try {
          await step(s)
        } catch (e) {
          console.error('[piano] prune step failed:', e instanceof Error ? e.message : e)
        }
      }
      console.log(
        `[piano] prune: ${s.sessions} sessions, ${s.dirs} empty dirs, ${s.trust} trust entries, ${s.releases} releases`,
      )
      return s
    } finally {
      running = false
    }
  }

  let first: NodeJS.Timeout | undefined
  let every: NodeJS.Timeout | undefined
  const start = () => {
    first = setTimeout(() => {
      void run()
      every = setInterval(() => void run(), d.everyMs ?? DAY)
      every.unref()
    }, d.firstMs ?? 60_000)
    first.unref()
  }
  const stop = () => {
    clearTimeout(first)
    clearInterval(every)
  }
  return { run, start, stop }
}

export class Prune extends Context.Service<Prune, ReturnType<typeof makePrune>>()('piano/services/Prune') {
  static readonly layer = Layer.effect(
    Prune,
    Effect.gen(function* () {
      const db = yield* Db
      const pi = yield* Pi
      const config = yield* PiConfig
      const agentDir = defaultAgentDir()
      const prune = makePrune({
        enabled: () => config.piano.get().prune,
        sessionsRoot: defaultSessionsRoot(),
        agentDir,
        busy: pi.has,
        activeIds: () =>
          Effect.runPromise(db.all<{ session_id: string }>('SELECT session_id FROM chat_active')).then((r) =>
            r.map((x) => x.session_id),
          ),
        trustStore: async () => new (await loadInstalledPi(agentDir)).ProjectTrustStore(agentDir),
      })
      yield* Effect.acquireRelease(
        Effect.sync(() => prune.start()),
        () => Effect.sync(() => prune.stop()),
      )
      return Prune.of(prune)
    }),
  )
}
