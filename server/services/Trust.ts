import { Context, Effect, Layer, Schema } from 'effect'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { envAgentDir } from '../utils/sessionFile'

/** Thrown by `Pi` when a trust decision is needed before spawning; the API maps it to 409 `trust_required`. */
export class TrustRequired extends Schema.TaggedError<TrustRequired>()('TrustRequired', {
  message: Schema.String,
  cwd: Schema.String,
}) {}
export class TrustError extends Schema.TaggedError<TrustError>()('TrustError', { message: Schema.String }) {}

export type TrustChoice = 'trust' | 'trust_parent' | 'trust_session' | 'deny' | 'deny_session'
export const TRUST_CHOICES: ReadonlyArray<TrustChoice> = [
  'trust',
  'trust_parent',
  'trust_session',
  'deny',
  'deny_session',
]

export interface TrustCheck {
  required: boolean
  /** Canonical cwd (what pi's store keys on). */
  cwd: string
  parent?: string
  /** pi's own wording (project-trust.js). */
  prompt: string
  options: Array<{ choice: TrustChoice; label: string }>
}

/** The slice of the installed pi package we use (public exports of `@earendil-works/pi-coding-agent`). */
export interface PiTrustModule {
  hasTrustRequiringProjectResources(cwd: string): boolean
  ProjectTrustStore: new (agentDir: string) => {
    get(cwd: string): boolean | null
    setMany(updates: Array<{ path: string; decision: boolean | null }>): void
  }
}

export const defaultAgentDir = (env: NodeJS.ProcessEnv = process.env) =>
  resolve(envAgentDir(env) || join(env.HOME || homedir(), '.pi/agent'))

/** `install/current-version` → the installed release's entry point (re-resolved on every use, so `pi update` is followed). */
export const installedPiEntry = (agentDir: string): string => {
  const v = readFileSync(join(agentDir, 'install', 'current-version'), 'utf8').trim()
  return join(agentDir, 'install/releases', v, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')
}

const modules = new Map<string, Promise<PiTrustModule>>()
// Opaque to bundlers: the path is only known at run time.
const dynImport = new Function('u', 'return import(u)') as (u: string) => Promise<PiTrustModule>
export const loadInstalledPi = (agentDir: string): Promise<PiTrustModule> => {
  const entry = installedPiEntry(agentDir)
  let m = modules.get(entry)
  if (!m) modules.set(entry, (m = dynImport(pathToFileURL(entry).href)))
  return m
}

const canon = (p: string) => {
  try {
    return realpathSync(resolve(p))
  } catch {
    return resolve(p)
  }
}

const readDefaultTrust = (agentDir: string): 'ask' | 'always' | 'never' => {
  try {
    const v = JSON.parse(
      readFileSync(join(agentDir, 'settings.json'), 'utf8').replace(/^\uFEFF/, ''),
    ).defaultProjectTrust
    return v === 'always' || v === 'never' ? v : 'ask'
  } catch {
    return 'ask'
  }
}

export interface TrustOptions {
  agentDir: string
  /** Defaults to importing the installed release. Tests inject a fake. */
  load?: (agentDir: string) => Promise<PiTrustModule>
  /** Session-only choices (until restart). Defaults to a process-wide map that survives HMR. */
  session?: Map<string, boolean>
}

const g = globalThis as { __pianoTrustSession?: Map<string, boolean> }

/** Pi's own options (trust-manager.js `getProjectTrustOptions`, session-only included). */
const optionsFor = (cwd: string, parent: string | undefined) => [
  { choice: 'trust' as const, label: 'Trust' },
  ...(parent ? [{ choice: 'trust_parent' as const, label: `Trust parent folder (${parent})` }] : []),
  { choice: 'trust_session' as const, label: 'Trust (this session only)' },
  { choice: 'deny' as const, label: 'Do not trust' },
  { choice: 'deny_session' as const, label: 'Do not trust (this session only)' },
]

export const makeTrust = (opts: TrustOptions) => {
  const load = opts.load ?? loadInstalledPi
  const session = opts.session ?? (g.__pianoTrustSession ??= new Map())
  const fail = (e: unknown) => new TrustError({ message: e instanceof Error ? e.message : 'trust check failed' })

  const check = (cwdIn: string): Effect.Effect<TrustCheck, TrustError> =>
    Effect.tryPromise({
      try: async () => {
        const cwd = canon(cwdIn)
        const parentDir = dirname(cwd)
        const parent = parentDir === cwd ? undefined : parentDir
        const base = { cwd, ...(parent ? { parent } : {}), prompt: promptFor(cwd), options: optionsFor(cwd, parent) }
        if (session.has(cwd) || readDefaultTrust(opts.agentDir) !== 'ask') return { ...base, required: false }
        const pi = await load(opts.agentDir)
        if (!pi.hasTrustRequiringProjectResources(cwd)) return { ...base, required: false }
        const saved = new pi.ProjectTrustStore(opts.agentDir).get(cwd)
        return { ...base, required: saved === null }
      },
      catch: fail,
    })

  const choose = (cwdIn: string, choice: TrustChoice): Effect.Effect<void, TrustError> =>
    Effect.tryPromise({
      try: async () => {
        const cwd = canon(cwdIn)
        if (choice === 'trust_session' || choice === 'deny_session') {
          session.set(cwd, choice === 'trust_session')
          return
        }
        const parent = dirname(cwd)
        const updates =
          choice === 'trust'
            ? [{ path: cwd, decision: true }]
            : choice === 'deny'
              ? [{ path: cwd, decision: false }]
              : // Same updates pi writes for "Trust parent folder": parent trusted, child key cleared.
                parent === cwd
                ? undefined
                : [
                    { path: parent, decision: true },
                    { path: cwd, decision: null },
                  ]
        if (!updates) throw new Error('No parent folder')
        const pi = await load(opts.agentDir)
        new pi.ProjectTrustStore(opts.agentDir).setMany(updates)
      },
      catch: fail,
    })

  /** `--approve` / `--no-approve` for a session-only choice on this cwd, else none (pi reads its own store). */
  const approveFlag = (cwd: string): '--approve' | '--no-approve' | undefined => {
    const v = session.get(canon(cwd))
    return v === undefined ? undefined : v ? '--approve' : '--no-approve'
  }

  return { check, choose, approveFlag }
}

const promptFor = (cwd: string) =>
  `Trust project folder?\n${cwd}\n\nThis allows pi to load .pi settings and resources, install missing project packages, and execute project extensions.`

export class Trust extends Context.Service<Trust, ReturnType<typeof makeTrust>>()('piano/services/Trust') {
  static readonly layer = Layer.sync(Trust, () => Trust.of(makeTrust({ agentDir: defaultAgentDir() })))
}

/** Validates a client-supplied cwd: absolute and an existing directory. */
export const isUsableCwd = (cwd: unknown): cwd is string =>
  typeof cwd === 'string' && cwd.startsWith('/') && existsSync(cwd)
