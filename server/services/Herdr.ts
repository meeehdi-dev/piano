import { Context, Effect, Layer, Schema } from 'effect'
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import type { Worktree } from '../../shared/types/project'
import { BadRequest } from './Errors'
import { AppConfig } from './Config'

/** herdr is down, missing, too slow or answered something unparsable. Callers treat it as "offline". */
export class HerdrOffline extends Schema.TaggedError<HerdrOffline>()('HerdrOffline', { message: Schema.String }) {}
/** herdr answered with an error (JSON on stderr, exit 1) or a syntax error (exit 2, code `syntax`). */
export class HerdrError extends Schema.TaggedError<HerdrError>()('HerdrError', {
  code: Schema.String,
  message: Schema.String,
}) {}

export type AgentStatus = 'working' | 'blocked' | 'idle' | 'done' | 'unknown'
export interface AgentInfo { status: AgentStatus; paneId: string; workspaceId: string }
export type AgentMap = ReadonlyMap<string, AgentInfo>
export interface AgentSnapshot { online: boolean; agents: AgentMap }

const TIMEOUT_MS = 5000
const POLL_MS = 3000

// Shapes observed on herdr 0.9.5 (see tests/fixtures/*).
interface WorkspaceRow {
  workspace_id: string
  label: string
  worktree?: { repo_root: string; is_linked_worktree: boolean; checkout_path: string }
}
interface WorktreeRow {
  branch: string | null
  is_linked_worktree: boolean
  path: string
  open_workspace_id?: string
}
interface AgentRow {
  agent: string
  agent_status: AgentStatus
  agent_session?: { value?: string }
  pane_id: string
  workspace_id: string
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Never leak piano's own herdr context (pane/session) into the CLI: it must hit the default session. */
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('HERDR_')) delete env[k]
  return env
}

/** Error codes that mean the herdr server itself is unreachable. */
const OFFLINE_CODE = /socket|connect|not_running|server_unavailable|no_server/i

const run = (bin: string, args: ReadonlyArray<string>): Promise<{ result?: any }> =>
  new Promise((ok, fail) => {
    execFile(bin, [...args], { timeout: TIMEOUT_MS, env: cleanEnv(), maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = err as NodeJS.ErrnoException & { code?: string | number; killed?: boolean }
        if (typeof e.code === 'number') {
          let parsed: any
          try { parsed = JSON.parse(stderr || stdout) } catch { /* not JSON */ }
          // No JSON error body (e.g. plain "failed to connect"): the server is not answering.
          if (e.code !== 2 && !parsed?.error?.code) return fail(new HerdrOffline({ message: stderr.trim() || `herdr exited ${e.code}` }))
          const code = e.code === 2 ? 'syntax' : parsed.error.code
          if (OFFLINE_CODE.test(code)) return fail(new HerdrOffline({ message: parsed?.error?.message ?? code }))
          return fail(new HerdrError({ code, message: parsed?.error?.message ?? (stderr.trim() || `herdr exited ${e.code}`) }))
        }
        return fail(new HerdrOffline({ message: e.killed ? 'herdr timed out' : `herdr not runnable (${e.code ?? 'error'})` }))
      }
      // `pane run` acknowledges with exit 0 and no output.
      if (!stdout.trim()) return ok({})
      try { ok(JSON.parse(stdout)) } catch { fail(new HerdrOffline({ message: 'herdr output is not JSON' })) }
    })
  })

export const makeHerdr = (bin: string) => {
  /** For `status()` only. Never starts or creates a session. */
  const online = async (): Promise<boolean> => {
    try {
      const r: any = await run(bin, ['session', 'list', '--json'])
      return (r.sessions ?? []).some((s: any) => s.default === true && s.running === true)
    } catch (e) {
      if (e instanceof HerdrOffline) return false
      throw e
    }
  }

  const call = async (args: ReadonlyArray<string>): Promise<any> => {
    // No pre-flight for reads: a missing binary / socket surfaces as HerdrOffline from `run`.
    const r = await run(bin, args)
    if (r.result === undefined) throw new HerdrOffline({ message: 'unexpected herdr response' })
    return r.result
  }

  /** Mutating commands only: confirm the default session is running first, so a write never starts or hits another one. */
  const write = async (args: ReadonlyArray<string>): Promise<any> => {
    if (!(await online())) throw new HerdrOffline({ message: 'herdr is not running' })
    return call(args)
  }

  /** Commands with no result body (`pane run`, `* focus`): exit 0 is the acknowledgement. */
  const act = async (args: ReadonlyArray<string>): Promise<void> => { await run(bin, args) }

  const fx = <A>(f: () => Promise<A>) =>
    Effect.tryPromise({
      try: f,
      catch: (e) =>
        e instanceof HerdrOffline || e instanceof HerdrError || e instanceof BadRequest
          ? e
          : new HerdrOffline({ message: e instanceof Error ? e.message : 'herdr failed' }),
    })

  const fetchAgents = async (): Promise<AgentMap> => {
    const out = new Map<string, AgentInfo>()
    for (const a of ((await call(['agent', 'list'])).agents ?? []) as AgentRow[]) {
      const file = a.agent === 'pi' ? a.agent_session?.value : undefined
      if (file) out.set(file, { status: a.agent_status, paneId: a.pane_id, workspaceId: a.workspace_id })
    }
    return out
  }

  // Poller: one timer while at least one listener is subscribed.
  const listeners = new Set<(s: AgentSnapshot) => void>()
  let timer: NodeJS.Timeout | undefined
  let busy = false
  let last: AgentSnapshot = { online: false, agents: new Map() }
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      last = { online: true, agents: await fetchAgents() }
    } catch (e) {
      // A server error is not "offline", but ownership is unknowable: report offline, keep going.
      last = { online: false, agents: new Map() }
    } finally {
      busy = false
    }
    for (const l of listeners) l(last)
  }
  const stop = () => { if (timer) clearInterval(timer); timer = undefined }

  return {
    status: () => fx(online).pipe(Effect.map((o) => (o ? 'online' : 'offline') as 'online' | 'offline'), Effect.orElseSucceed(() => 'offline' as const)),

    /** Workspace of the repo's primary checkout; created (no focus) when missing. */
    ensureWorkspace: (repoPath: string, label: string) =>
      fx(async () => {
        const root = resolve(repoPath)
        const list = ((await call(['workspace', 'list'])).workspaces ?? []) as WorkspaceRow[]
        const hit = list.find((w) => w.worktree?.repo_root === root && !w.worktree.is_linked_worktree)
        if (hit) return hit.workspace_id
        const r = await write(['workspace', 'create', '--cwd', root, '--label', label, '--no-focus'])
        return r.workspace.workspace_id as string
      }),

    /** Unique repo roots of non-linked workspaces. */
    repoRoots: () =>
      fx(async (): Promise<string[]> => {
        const list = ((await call(['workspace', 'list'])).workspaces ?? []) as WorkspaceRow[]
        return [...new Set(list.flatMap((w) => (w.worktree && !w.worktree.is_linked_worktree ? [w.worktree.repo_root] : [])))]
      }),

    /** Linked worktrees only (the primary checkout is the repo itself). */
    listWorktrees: (repoPath: string) =>
      fx(async (): Promise<Worktree[]> => {
        const r = await call(['worktree', 'list', '--cwd', resolve(repoPath)])
        return ((r.worktrees ?? []) as WorktreeRow[])
          .filter((w) => w.is_linked_worktree)
          .map((w) => ({ path: w.path, branch: w.branch ?? '', ...(w.open_workspace_id ? { workspaceId: w.open_workspace_id } : {}) }))
      }),

    createWorktree: (repoPath: string, branch: string, base: string, label: string) =>
      fx(async (): Promise<Worktree> => {
        // Values go in argv (no shell), but a leading `-` would still be read as an option.
        for (const v of [branch, base, label]) {
          if (!v.trim() || v.startsWith('-')) throw new BadRequest({ message: 'Invalid branch, base or label' })
        }
        const r = await write(['worktree', 'create', '--cwd', resolve(repoPath), '--branch', branch, '--base', base, '--label', label, '--no-focus'])
        // Response shape not verified (read-only rule): accept the plausible spots.
        const wt = r.worktree ?? r.workspace?.worktree
        const path = wt?.path ?? wt?.checkout_path
        if (typeof path !== 'string') throw new HerdrOffline({ message: 'unexpected worktree create response' })
        return { path, branch, workspaceId: r.workspace?.workspace_id }
      }),

    /** file → herdr status/pane, for panes running `pi` whose session file is known. */
    agentsBySessionFile: () => fx(fetchAgents),

    /** New tab in the workspace running `pi --session <id>`. Never focuses. */
    openInTerminal: (workspaceId: string, cwd: string, label: string, sessionId: string) =>
      fx(async () => {
        if (!SAFE_ID.test(sessionId)) throw new BadRequest({ message: 'Invalid session id' })
        const tab = await write(['tab', 'create', '--workspace', workspaceId, '--cwd', cwd, '--label', label, '--no-focus'])
        const paneId = tab.root_pane.pane_id as string
        const tabId = tab.tab.tab_id as string
        await act(['pane', 'run', paneId, `pi --session ${sessionId}`])
        // The owner asked for it: switch herdr to the new tab so they can keep going there.
        await act(['workspace', 'focus', workspaceId])
        await act(['tab', 'focus', tabId])
        return { tabId, paneId }
      }),

    /** Calls `cb` right away with the last snapshot, then every 3 s while subscribed. Returns unsubscribe. */
    subscribe: (cb: (s: AgentSnapshot) => void) =>
      Effect.sync(() => {
        listeners.add(cb)
        if (!timer) {
          timer = setInterval(() => void tick(), POLL_MS)
          timer.unref()
          void tick()
        } else cb(last)
        return () => {
          listeners.delete(cb)
          if (listeners.size === 0) stop()
        }
      }),

    dispose: () => { listeners.clear(); stop() },
  }
}

export class Herdr extends Context.Service<Herdr, ReturnType<typeof makeHerdr>>()('piano/services/Herdr') {
  static readonly layer = Layer.effect(
    Herdr,
    Effect.gen(function*() {
      const { herdrBin } = yield* AppConfig
      const h = makeHerdr(herdrBin)
      yield* Effect.addFinalizer(() => Effect.sync(h.dispose))
      return Herdr.of(h)
    }),
  )
}
