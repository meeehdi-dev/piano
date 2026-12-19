import { Context, Effect, Layer, Schema } from 'effect'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { envAgentDir } from '../utils/sessionFile'

/** Thrown by `Pi` when a trust decision is needed before spawning; the API maps it to 409 `trust_required`. */
export class TrustRequired extends Schema.TaggedError<TrustRequired>()('TrustRequired', {
  message: Schema.String,
  cwd: Schema.String,
}) {}
export class TrustError extends Schema.TaggedError<TrustError>()('TrustError', { message: Schema.String }) {}

export type TrustChoice = 'trust' | 'deny'
export const TRUST_CHOICES: ReadonlyArray<TrustChoice> = ['trust', 'deny']

export interface TrustCheck {
  required: boolean
  /** Canonical cwd (what pi's store keys on). */
  cwd: string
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
}

/** Fewer than pi's own options (no parent / session-only), by owner choice. Deny first, Trust last (primary). */
const options = [
  { choice: 'deny' as const, label: 'Do not trust' },
  { choice: 'trust' as const, label: 'Trust' },
]

export const makeTrust = (opts: TrustOptions) => {
  const load = opts.load ?? loadInstalledPi
  const fail = (e: unknown) => new TrustError({ message: e instanceof Error ? e.message : 'trust check failed' })

  const check = (cwdIn: string): Effect.Effect<TrustCheck, TrustError> =>
    Effect.tryPromise({
      try: async () => {
        const cwd = canon(cwdIn)
        const base = { cwd, options }
        if (readDefaultTrust(opts.agentDir) !== 'ask') return { ...base, required: false }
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
        const updates = [{ path: cwd, decision: choice === 'trust' }]
        const pi = await load(opts.agentDir)
        new pi.ProjectTrustStore(opts.agentDir).setMany(updates)
      },
      catch: fail,
    })

  return { check, choose }
}

export class Trust extends Context.Service<Trust, ReturnType<typeof makeTrust>>()('piano/services/Trust') {
  static readonly layer = Layer.sync(Trust, () => Trust.of(makeTrust({ agentDir: defaultAgentDir() })))
}

/** Validates a client-supplied cwd: absolute and an existing directory. */
export const isUsableCwd = (cwd: unknown): cwd is string =>
  typeof cwd === 'string' && cwd.startsWith('/') && existsSync(cwd)
