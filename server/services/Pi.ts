import { Context, Effect, Layer, Schema } from 'effect'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseQuestionnaire } from '../../shared/utils/questionnaire'
import type { ChatDialog, ChatLive, ChatTarget, ChatModel, ModelOption } from '../../shared/types/chat'
import {
  ensureHost,
  HostChild as HostChildClass,
  hostClient,
  hostVersion,
  type HostChild,
  type HostClient,
  type HostOptions,
} from '../utils/piHost'
import { RpcClient, type RpcRecord } from '../utils/rpc'
import { normIcon } from '../utils/icons'
import { subagentView } from '../utils/subagent'
import { toolDiff } from '../utils/toolDiff'
import { thinkingLevels } from '../utils/thinking'
import { listTargets } from '../utils/targets'
import { AppConfig } from './Config'
import { Agents } from './Agents'
import { PiConfig } from './PiConfig'
import { Projects } from './Projects'
import { defaultAgentDir, Trust, TrustRequired } from './Trust'

export class PiError extends Schema.TaggedError<PiError>()('PiError', { message: Schema.String }) {}

type Tool = ChatLive['tools'][number]

/** What subscribers get: the whole live state on every change, plus fire-and-forget extras. */
export type PiEvent =
  | { type: 'live'; live: ChatLive }
  | { type: 'notify'; message: string; level: 'info' | 'warning' | 'error' }
  /** Messages queued behind the running turn (pending bubbles). */
  | { type: 'queue'; steering: string[]; followUp: string[] }

export type Disposition = 'started' | 'queued' | 'handled'

export interface PiState {
  sessionFile?: string
  sessionId?: string
  sessionName?: string
  isStreaming?: boolean
  model?: { provider: string; id: string }
  thinkingLevel?: string
}

/** Answers `piano:chats` / `piano:send_chat`: a reply for pi, or a confirm card for the owner. `caller` is the process that raised it. */
export type PianoHandler = (
  caller: { file: string; cwd: string },
  title: string,
  placeholder: string,
) => Promise<{ reply: unknown } | { confirm: { title: string; sendChat: NonNullable<ChatDialog['sendChat']> } }>

export interface MakePiOptions {
  piBin: string
  agentDir: string
  /** Base env for children (see childEnv). */
  env?: NodeJS.ProcessEnv
  /** Pooled processes live in a detached pi host (survives server reloads). Without it: direct child processes. */
  host?: HostOptions
  idleMs?: number
  /** Test-only: backoff before each respawn of a pi that started without a model (default 500, 1500 ms). */
  authRetryMs?: number[]
  /** Test-only: abort request timeout (default 60 s). */
  abortMs?: number
  /** Test-only: dead-cwd sweep interval (default 15 s). */
  sweepMs?: number
  modelsTtlMs?: number
  /** piano's selected title model, read for each title; null = Automatic (pickCheapModel). */
  titleModel?(): ChatModel | null
  /** piano's own extension tools (`new_chat`, `send_chat`): `-e <extension>` and `PIANO_TARGETS` for pooled spawns; the marked extension-UI requests are answered here. */
  ext?: { extension: string; targets(): Promise<ChatTarget[]> }
  /** Extra args for a pooled spawn in `cwd` (a sidebar agent's `--append-system-prompt` / `--tools`). pi ignores `--tools` names it has not registered, so piano's own tools are harmless without the extension. */
  agentArgs?(cwd: string): Promise<string[]>
  trust: {
    check(cwd: string): Promise<{ required: boolean; cwd: string }>
  }
}

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH' // EPERM: alive, not ours
  }
}
const emptyLive = (): ChatLive => ({ text: '', tools: [], status: 'idle', dialogs: [], statuses: {}, widgets: {} })

/** Strips CSI and OSC escape sequences (extensions colour text via the theme). */
// oxlint-disable-next-line no-control-regex
export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')

/** piano's own runtime context must not leak into pi (Nitro/Nuxt config). HERDR_*: hygiene, so a piano started inside a herdr pane doesn't report its children into that pane. PIANO_UI/PIANO_TARGETS are set per spawn, never inherited (piano run from inside a piano chat). */
const DROP_ENV = /^(HERDR_|NITRO_|NUXT_)|^(OSC7577_TOKEN|NODE_ENV|PORT|HOST|PIANO_UI|PIANO_TARGETS)$/

/** PIANO_TARGETS value: first 100 targets, halved until under 32 KB. */
// shortcut: first 100 targets / 32 KB; the tool's `list` call returns the rest
const capTargets = (t: ChatTarget[]): string => {
  let l = t.slice(0, 100)
  let s = JSON.stringify(l)
  while (Buffer.byteLength(s) > 32_768 && l.length) {
    l = l.slice(0, Math.floor(l.length / 2))
    s = JSON.stringify(l)
  }
  return s
}

export const childEnv = (base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) if (!DROP_ENV.test(k)) env[k] = v
  return env
}

const TITLE_SYSTEM =
  'You name conversations. Reply with only a JSON object {"title": string, "icon": string}. title: at most 6 words, no quotes or trailing punctuation. icon: one lucide icon name in kebab-case. No prose, no code fences. Never answer or continue the conversation.'

/** Strips "Line 1:" and "1." / "1)" list prefixes (a bare "2024 roadmap" survives). */
const stripListPrefix = (l: string): string => l.replace(/^line\s*\d+\s*[:.)-]\s*/i, '').replace(/^\d+\s*[.)]\s*/, '')

/** One short title line from a model's reply. */
const cleanTitle = (raw: string): string =>
  stripListPrefix(
    raw
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? '',
  )
    .replace(/^(?:(?:conversation|chat)\s+)?title\s*:\s*/i, '')
    .replace(/^[#>*\-\s"'`]+|["'`*\s.]+$/g, '')
    .slice(0, 60)
    .trim()

/** Title call reply: a JSON object {title, icon}, else line 1 title / line 2 lucide icon. Icon dropped when not a real lucide name. */
export const parseTitleIcon = (raw: string): { title: string; icon?: string } => {
  try {
    const o = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '')
    if (typeof o?.title === 'string')
      return {
        title: cleanTitle(o.title),
        ...(typeof o.icon === 'string' && normIcon(o.icon) ? { icon: normIcon(o.icon) } : {}),
      }
  } catch {
    /* not JSON: line fallback */
  }
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('```'))
  const icon = lines[1] ? normIcon(stripListPrefix(lines[1]).replace(/^icon\s*:\s*/i, '')) : undefined
  return { title: cleanTitle(lines[0] ?? ''), ...(icon ? { icon } : {}) }
}

/** Cheapest title model: claude-code/claude-haiku-*, then anthropic/claude-haiku-*, else the session's own. */
const pickCheapModel = (models: ReadonlyArray<ModelOption>, current?: ChatModel | null): ChatModel | undefined => {
  for (const provider of ['claude-code', 'anthropic']) {
    const m = models.find((x) => x.provider === provider && x.modelId.startsWith('claude-haiku'))
    if (m) return { provider: m.provider, modelId: m.modelId }
  }
  return current ?? undefined
}

interface Proc {
  client: RpcClient
  cwd: string
  key?: string
  live: ChatLive
  queue: { steering: string[]; followUp: string[] }
  timer?: NodeJS.Timeout
  /** Pending dialogs; `run`: it arrived while a run was active (pi drops those when the run settles). */
  dialogs: Map<string, { timer?: NodeJS.Timeout; run: boolean }>
  closing: boolean
  /** Set when backed by the pi host. */
  host?: HostChild
  /** Left running in the host on shutdown: its exit is not ours to report. */
  detached?: boolean
  /** `agent_start` events seen since the last prompt was sent. */
  agentStarts: number
  /** Tail of the dequeue operations; `prompt` waits for it so a send never lands inside a clear/re-queue. */
  queueOp?: Promise<unknown>
}

export const makePi = (o: MakePiOptions) => {
  const idleMs = o.idleMs ?? 60_000
  const procs = new Map<string, Proc>()
  const spawning = new Map<string, Promise<Proc>>()
  /** Last live state of sessions whose process crashed, until the next send. */
  const crashed = new Map<string, ChatLive>()
  const subs = new Map<string, Set<(e: PiEvent) => void>>()
  /** Open SSE streams per session file: no idle close while > 0. */
  const holds = new Map<string, number>()
  let host: HostClient | undefined
  let modelCache: { at: number; models: ModelOption[] } | undefined

  const emit = (key: string | undefined, e: PiEvent) => {
    if (key)
      for (const cb of subs.get(key) ?? []) {
        try {
          cb(e)
        } catch {
          /* subscriber bug must not break the pool */
        }
      }
  }
  const pushLive = (p: Proc) => emit(p.key, { type: 'live', live: structuredClone(p.live) })

  /** Idle close: 60 s after the run settled, unless a dialog is pending or a run is active. */
  const touch = (p: Proc) => {
    clearTimeout(p.timer)
    if (p.live.status === 'running' || p.live.dialogs.length || p.closing || (p.key && holds.get(p.key))) return
    p.timer = setTimeout(() => {
      void closeProc(p)
    }, idleMs)
  }

  const dropDialog = (p: Proc, id: string) => {
    clearTimeout(p.dialogs.get(id)?.timer)
    p.dialogs.delete(id)
    p.live.dialogs = p.live.dialogs.filter((d) => d.requestId !== id)
  }
  const clearDialogs = (p: Proc) => {
    for (const id of [...p.dialogs.keys()]) dropDialog(p, id)
  }

  const closeProc = async (p: Proc, termMs?: number) => {
    p.closing = true
    clearTimeout(p.timer)
    clearDialogs(p)
    await p.client.close(termMs)
  }

  const cwdGone = (p: Proc) => !!p.cwd && !existsSync(p.cwd)
  const queuedTexts = (p: Proc) => [...p.queue.steering, ...p.queue.followUp]

  const upsertTool = (p: Proc, t: Partial<Tool> & { id: string }) => {
    const cur = p.live.tools.find((x) => x.id === t.id)
    if (cur) Object.assign(cur, t)
    else p.live.tools.push({ type: 'tool', name: '', args: undefined, ...t })
  }
  const text = (r: any): string =>
    (r?.content ?? [])
      .filter((c: any) => c?.type === 'text')
      .map((c: any) => c.text)
      .join('')

  const addDialog = (p: Proc, r: RpcRecord, d: ChatDialog) => {
    dropDialog(p, r.id)
    p.live.dialogs.push(d)
    clearTimeout(p.timer)
    // pi auto-resolves on its own timeout; mirror that so the card does not linger.
    const timer =
      typeof r.timeout === 'number'
        ? setTimeout(() => {
            dropDialog(p, r.id)
            touch(p)
            pushLive(p)
          }, r.timeout)
        : undefined
    p.dialogs.set(r.id, { timer, run: p.live.status === 'running' })
  }

  let pianoHandler: PianoHandler | undefined

  /** `piano:targets` is answered at once; `piano:chats`, `piano:send_chat` and `piano:new_chat` go to the handler. Never reaches the generic dialog path. */
  const pianoRequest = async (p: Proc, r: RpcRecord) => {
    const reply = (v: unknown) =>
      p.client.send({ type: 'extension_ui_response', id: r.id, value: JSON.stringify(v) }).catch(() => {})
    if (r.title !== 'piano:targets') {
      const res = pianoHandler
        ? await pianoHandler({ file: p.key ?? '', cwd: p.cwd }, r.title, String(r.placeholder ?? '')).catch((e) => ({
            reply: { error: e instanceof Error ? e.message : 'failed' },
          }))
        : { reply: { error: 'unavailable' } }
      if (p.closing || !p.client.alive || p.live.status !== 'running') return // the run ended meanwhile
      if ('confirm' in res) {
        addDialog(p, r, { requestId: r.id, method: 'confirm', ...res.confirm })
        pushLive(p)
        return
      }
      return reply(res.reply)
    }
    const targets = await o.ext!.targets().catch(() => [] as ChatTarget[])
    if (p.closing || !p.client.alive || p.live.status !== 'running') return // the run ended while the list loaded
    return reply(targets)
  }

  const onEvent = (p: Proc, r: RpcRecord) => {
    const live = p.live
    switch (r.type) {
      case 'agent_start':
        p.agentStarts++
        clearTimeout(p.timer) // turns not started by prompt() must not meet a pending idle close
        live.status = 'running'
        delete live.error
        break
      case 'message_start':
        if (r.message?.role === 'assistant') {
          live.text = ''
          delete live.thinking
          live.tools = []
        }
        break
      case 'message_update': {
        const e = r.assistantMessageEvent ?? {}
        if (e.type === 'text_delta') live.text += e.delta
        else if (e.type === 'thinking_delta') live.thinking = (live.thinking ?? '') + e.delta
        else if (e.type === 'toolcall_end' && e.toolCall)
          upsertTool(p, { id: e.toolCall.id, name: e.toolCall.name, args: e.toolCall.arguments })
        else if (e.type === 'toolcall_start') upsertTool(p, { id: e.id, name: e.toolName })
        else return
        break
      }
      case 'message_end':
        if (r.message?.role !== 'assistant') return
        live.text = ''
        delete live.thinking // persisted entry takes over (tail of the session file)
        if (r.message.stopReason === 'error') live.error = String(r.message.errorMessage ?? 'The model request failed')
        break
      case 'tool_execution_start':
        upsertTool(p, { id: r.toolCallId, name: r.toolName, args: r.args })
        break
      case 'tool_execution_update': {
        // shortcut: keeps the last 4000 chars, raise if real tools need more
        const agents = subagentView(r.toolName, r.partialResult?.details, r.toolCallId)
        upsertTool(p, {
          id: r.toolCallId,
          name: r.toolName,
          partial: text(r.partialResult).slice(-4000),
          ...(agents ? { agents } : {}),
        })
        break
      }
      case 'tool_execution_end': {
        const agents = subagentView(r.toolName, r.result?.details, r.toolCallId)
        const diff = toolDiff(r.result?.details)
        upsertTool(p, {
          id: r.toolCallId,
          name: r.toolName,
          result: text(r.result),
          isError: !!r.isError,
          ...(agents ? { agents } : {}),
          ...(diff ? { diff } : {}),
        })
        delete p.live.tools.find((x) => x.id === r.toolCallId)!.partial
        break
      }
      case 'agent_settled':
        live.status = live.error ? 'error' : 'idle'
        live.text = ''
        delete live.thinking
        live.tools = []
        for (const [id, d] of [...p.dialogs]) if (d.run) dropDialog(p, id)
        p.queue = { steering: [], followUp: [] }
        touch(p)
        emit(p.key, { type: 'queue', ...p.queue })
        break
      case 'queue_update':
        p.queue = { steering: r.steering ?? [], followUp: r.followUp ?? [] }
        emit(p.key, { type: 'queue', ...p.queue })
        return
      case 'extension_ui_request': {
        if (r.method === 'notify') {
          emit(p.key, { type: 'notify', message: String(r.message ?? ''), level: r.notifyType ?? 'info' })
          return
        }
        if (r.method === 'setStatus') {
          if (typeof r.statusKey !== 'string') return
          if (typeof r.statusText === 'string')
            live.statuses[r.statusKey] = stripAnsi(r.statusText).replace(/[\r\n]+/g, ' ')
          else delete live.statuses[r.statusKey]
          break
        }
        if (r.method === 'setWidget') {
          if (typeof r.widgetKey !== 'string') return
          if (Array.isArray(r.widgetLines)) {
            live.widgets[r.widgetKey] = {
              lines: r.widgetLines.filter((l: unknown) => typeof l === 'string').map(stripAnsi),
              placement: r.widgetPlacement === 'belowEditor' ? 'belowEditor' : 'aboveEditor',
            }
          } else delete live.widgets[r.widgetKey]
          break
        }
        if (r.method === 'input' && r.title === 'piano:questionnaire') {
          const questionnaire = parseQuestionnaire(r.placeholder)
          if (!questionnaire) {
            void p.client
              .send({
                type: 'extension_ui_response',
                id: r.id,
                value: JSON.stringify({ error: 'invalid questionnaire' }),
              })
              .catch(() => {})
            return
          }
          addDialog(p, r, { requestId: r.id, method: 'input', title: 'Questionnaire', questionnaire })
          break
        }
        if (
          o.ext &&
          r.method === 'input' &&
          ['piano:targets', 'piano:new_chat', 'piano:chats', 'piano:send_chat'].includes(r.title)
        ) {
          void pianoRequest(p, r)
          return
        }
        if (!['select', 'confirm', 'input', 'editor'].includes(r.method)) return
        const d: ChatDialog = { requestId: r.id, method: r.method, title: String(r.title ?? '') }
        if (r.message !== undefined) d.message = r.message
        if (r.options)
          d.options = r.options.map((x: any) => (typeof x === 'string' ? x : String(x?.label ?? x?.value ?? x)))
        if (r.placeholder !== undefined) d.placeholder = r.placeholder
        if (r.prefill !== undefined) d.prefill = r.prefill
        addDialog(p, r, d)
        break
      }
      default:
        return
    }
    pushLive(p)
  }

  const onExit = (p: Proc, e: { code: number | null; signal: unknown }) => {
    if (p.detached) return
    clearTimeout(p.timer)
    const idle = p.live.status !== 'running' && !p.live.dialogs.length // before clearDialogs
    clearDialogs(p)
    if (p.key && procs.get(p.key) === p) procs.delete(p.key)
    // quiet reset: closing, the host socket dropped (server reload, pi lives on), or idle exit (nothing lost)
    // shortcut: a pi-host crash mid-run also reports null/null and shows as idle; upgrade: host sends an explicit drop reason
    const hostDrop = !!p.host && e.code == null && e.signal == null
    if (p.closing || hostDrop || (idle && p.live.status !== 'error')) {
      p.live = emptyLive()
    } else {
      const tail = p.client.stderrTail.trim()
      if (!idle) {
        p.live.status = 'error'
        p.live.error = `pi exited unexpectedly${tail ? `: ${tail.slice(-300)}` : ''}`
      } // else: keep the model error of the last run
      p.live.dialogs = []
      p.live.statuses = {}
      p.live.widgets = {}
      if (p.key) crashed.set(p.key, structuredClone(p.live))
    }
    pushLive(p)
  }

  /** Spawns `pi --mode rpc [--session file] [...extra]` in `cwd`, after the trust check. Not yet in the pool. */
  const spawnProc = async (cwd: string, file?: string, extra: string[] = [], direct = false): Promise<Proc> => {
    const agent = !direct && o.agentArgs ? await o.agentArgs(cwd) : [] // may create an agent's default folder
    if (!existsSync(cwd)) throw new PiError({ message: 'folder missing' })
    const trust = await o.trust.check(cwd)
    if (trust.required) throw new TrustRequired({ message: 'trust_required', cwd: trust.cwd })
    const nc = !direct ? o.ext : undefined
    const args = [
      '--mode',
      'rpc',
      ...(nc ? ['-e', nc.extension] : []),
      ...(file ? ['--session', file] : []),
      ...agent,
      ...extra,
    ]
    const targets = nc ? await nc.targets().catch(() => [] as ChatTarget[]) : undefined
    return startChild(args, cwd, file, direct, {
      ...(direct ? {} : { PIANO_UI: '1' }),
      ...(targets ? { PIANO_TARGETS: capTargets(targets) } : {}),
    })
  }

  const newProc = (child: ConstructorParameters<typeof RpcClient>[0], cwd: string, key?: string): Proc => {
    const p: Proc = {
      client: new RpcClient(child),
      cwd,
      key,
      live: emptyLive(),
      queue: { steering: [], followUp: [] },
      dialogs: new Map(),
      closing: false,
      agentStarts: 0,
    }
    if (child instanceof HostChildClass) p.host = child
    p.client.on((r) => onEvent(p, r))
    void p.client.exited.then((e) => onExit(p, e))
    return p
  }

  /** `direct`: always a plain child (short-lived helpers: models, fork); else through the host when in use. */
  const startChild = async (
    args: string[],
    cwd: string,
    key?: string,
    direct = false,
    extraEnv: NodeJS.ProcessEnv = {},
  ): Promise<Proc> => {
    await ready
    const env = () => ({ ...childEnv(o.env ?? process.env), ...extraEnv }) // after childEnv: PIANO_* must survive its filter
    const hostSpawn = (h: HostClient) => h.spawn({ args, cwd, env: env(), meta: { ...(key ? { key } : {}), cwd } })
    /** A pooled child from the host (restarting it if it exited); undefined = spawn directly. */
    const hostChild = async (): Promise<HostChild | undefined> => {
      if (!host || direct) return undefined
      try {
        return await hostSpawn(host)
      } catch (e: any) {
        if (e?.code !== 'ENOENT' && e?.code !== 'ECONNREFUSED') throw e
        const h = await restartHost() // the host exited (idle exit): start a new one
        return h ? hostSpawn(h) : undefined
      }
    }
    const spawnOnce = async (): Promise<{ p: Proc; noModel: boolean }> => {
      const hc = await hostChild()
      const p = hc
        ? newProc(hc, cwd, key)
        : newProc(spawn(o.piBin, args, { cwd, env: env(), stdio: ['pipe', 'pipe', 'pipe'] }), cwd, key)
      try {
        const st = await p.client.request<PiState>({ type: 'get_state' })
        if (st?.sessionFile) p.key = st.sessionFile
        return { p, noModel: !st?.model || st.model.provider === 'unknown' }
      } catch (e) {
        await closeProc(p)
        throw new PiError({ message: e instanceof Error ? e.message : 'pi failed to start' })
      }
    }
    // pi checks claude-code auth once at startup; a transient failure leaves the placeholder model for the process's life: respawn.
    const delays = args.includes('--fork') ? [] : (o.authRetryMs ?? [500, 1500]) // --fork writes a session file at startup: a retry would leave a duplicate
    let r = await spawnOnce()
    for (const ms of delays) {
      if (!r.noModel) break
      await closeProc(r.p)
      await new Promise((res) => setTimeout(res, ms))
      r = await spawnOnce()
    }
    return r.p
  }

  let restarting: Promise<HostClient | undefined> | undefined
  /** The host is gone: start a fresh one (shared by concurrent callers). undefined = spawn directly from now on. */
  const restartHost = () =>
    (restarting ??= (async () => {
      try {
        const h = await ensureHost({ ...o.host!, socket: o.host!.socketFor?.() ?? o.host!.socket })
        if ((await h.hello()).version !== hostVersion(o.host!.script)) {
          await h.retire()
          throw new Error('pi host is outdated; retired it')
        }
        return (host = h)
      } catch (e) {
        host = undefined
        console.error('[piano] pi host could not restart, spawning directly:', e instanceof Error ? e.message : e)
        return undefined
      }
    })().finally(() => {
      restarting = undefined
    }))

  const adopt = (p: Proc) => {
    if (!p.key) return
    crashed.delete(p.key)
    procs.set(p.key, p)
    touch(p)
  }

  /** The process for `file`, spawned (resuming the session in `cwd`) if none runs. */
  const ensure = async (file: string, cwd: string): Promise<Proc> => {
    await ready // adopted host children must be in the pool first
    const cur = procs.get(file)
    if (cur) return cur
    let s = spawning.get(file)
    if (!s) {
      s = spawnProc(cwd, file)
        .then((p) => {
          p.key = file
          adopt(p)
          return p
        })
        .finally(() => spawning.delete(file))
      spawning.set(file, s)
    }
    return s
  }

  /** Resolves true when pooled processes go through the host (adopting its running children), false when falling back to direct spawns. Never rejects. */
  const ready: Promise<boolean> = o.host
    ? (async () => {
        const adoptFrom = async (h: HostClient, children: Awaited<ReturnType<HostClient['hello']>>['children']) => {
          for (const c of children) {
            const key = c.meta?.key
            if (!key) continue
            if (c.owner && c.owner !== process.pid && pidAlive(c.owner)) {
              console.error('[piano] pi host: child', c.id, 'is in use by piano pid', c.owner, '; leaving it alone')
              continue
            }
            const pooled = procs.get(key)
            // Duplicate key (two hosts, one session file): keep the running child, never close a running one for an idle one.
            if (pooled && c.running && pooled.live.status === 'running') {
              console.error('[piano] pi host: two running children for', key, '; leaving', c.id, 'alone')
              continue
            }
            try {
              const child = await h.attach(c.id)
              const dup = !!pooled && !c.running
              const p = newProc(child, String(c.meta?.cwd ?? ''), dup ? undefined : key) // a throwaway must not touch the chat's live view
              if (dup) {
                void closeProc(p)
                continue
              }
              await new Promise((r) => setImmediate(r)) // replay is delivered asynchronously through onEvent
              if (c.running && p.live.status === 'idle' && !p.live.dialogs.length) p.live.status = 'running'
              adopt(p)
              if (pooled) {
                pooled.key = undefined // incoming runs, pooled is idle: its exit must not push to the chat
                void closeProc(pooled)
              }
            } catch (e) {
              console.error('[piano] pi host: could not attach', c.id, e)
            }
          }
        }
        const h = await ensureHost(o.host!)
        const hello = await h.hello()
        // A stale host on the current socket (safety net): keep its chats, retire it, spawn directly.
        const stale = hello.version !== hostVersion(o.host!.script)
        if (!stale) host = h
        await adoptFrom(h, hello.children)
        if (stale) {
          await h.retire()
          console.error('[piano] pi host is outdated; retired it, spawning directly')
        }
        // Older hosts live on their own sockets: take over their running chats; they exit once those end.
        const dir = dirname(o.host!.socket)
        for (const f of readdirSync(dir)) {
          const s = join(dir, f)
          if (!/^pi-host(-[0-9a-f]+)?\.sock$/.test(f) || s === o.host!.socket) continue
          try {
            const old = hostClient(s)
            const oh = await old.hello()
            const foreign = oh.children.find((c) => c.owner && c.owner !== process.pid && pidAlive(c.owner))
            if (foreign) {
              console.error('[piano] old pi host', f, 'is in use by piano pid', foreign.owner, '; leaving it alone')
              continue
            }
            await adoptFrom(old, oh.children)
            await old.retire()
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code
            if (code === 'ENOENT') continue
            if (code === 'ECONNREFUSED' || code === 'ENOTSOCK') rmSync(s, { force: true }) // stale socket file
            else console.error('[piano] old pi host', f, 'could not be adopted:', e instanceof Error ? e.message : e)
          }
        }
        return !stale
      })().catch((e) => {
        host = undefined
        console.error('[piano] pi host unavailable, spawning directly:', e instanceof Error ? e.message : e)
        return false
      })
    : Promise.resolve(false)

  /** Kills pooled processes whose cwd was deleted (pi freezes there: ignores abort and SIGTERM). */
  // shortcut: a folder deleted then re-created within one sweep is not detected, upgrade by comparing inode
  const sweep = () => {
    for (const p of procs.values()) {
      if (p.closing || !cwdGone(p)) continue
      console.error('[piano] pi cwd is gone, killing process:', p.cwd)
      void closeProc(p, 1000)
    }
  }
  const sweeper = setInterval(sweep, o.sweepMs ?? 15_000)
  sweeper.unref()
  void ready.then(sweep) // re-attached host children carry their cwd from host meta

  const prompt = async (
    p: Proc,
    message: string,
    behavior: 'steer' | 'followUp' = 'steer',
    inOp = false,
  ): Promise<Disposition> => {
    if (!inOp && p.queueOp) await p.queueOp
    clearTimeout(p.timer)
    const running = p.live.status === 'running'
    p.agentStarts = 0
    // Mark running before the (slow) first response, so a second quick send is steered, not rejected.
    if (!running) {
      delete p.live.error
      p.live.status = 'running'
      pushLive(p)
    }
    try {
      const d = await p.client.request<{ disposition: Disposition }>({
        type: 'prompt',
        message,
        ...(running ? { streamingBehavior: behavior } : {}),
      })
      const disposition = d?.disposition ?? (running ? 'queued' : 'started')
      if (!running && disposition !== 'started' && !p.agentStarts) {
        p.live.status = 'idle'
        pushLive(p)
      } // handled without a run (an agent_start meant a run began)
      if (disposition !== 'started') touch(p)
      return disposition
    } catch (e) {
      if (!running && p.live.status === 'running' && p.client.alive) {
        p.live.status = 'idle'
        pushLive(p)
      }
      touch(p)
      throw new PiError({ message: e instanceof Error ? e.message : 'prompt failed' })
    }
  }

  const applyModel = async (p: Proc, m: ChatModel) => {
    await p.client.request({ type: 'set_model', provider: m.provider, modelId: m.modelId })
    if (m.thinkingLevel) await p.client.request({ type: 'set_thinking_level', level: m.thinkingLevel })
  }

  const api = {
    /** New chat: spawn without --session in `cwd`, apply the picked model, send the first prompt. */
    async start(a: { cwd: string; text: string; model?: ChatModel }) {
      const p = await spawnProc(a.cwd)
      try {
        if (a.model) await applyModel(p, a.model)
        const disposition = await prompt(p, a.text)
        const st = await p.client.request<PiState>({ type: 'get_state' })
        if (!st.sessionFile || !st.sessionId) throw new Error('pi returned no session')
        p.key = st.sessionFile
        p.host?.meta({ key: st.sessionFile, cwd: a.cwd })
        adopt(p)
        return { sessionFile: st.sessionFile, sessionId: st.sessionId, disposition }
      } catch (e) {
        await closeProc(p)
        throw e instanceof PiError
          ? e
          : new PiError({ message: e instanceof Error ? e.message : 'could not start chat' })
      }
    },
    /** Fork `source` into a new session owned by `cwd` (`pi --fork`; header cwd = `cwd`). The process is closed afterwards, never pooled. */
    async fork(a: { cwd: string; source: string }): Promise<{ sessionFile: string; sessionId: string }> {
      const p = await spawnProc(a.cwd, undefined, ['--fork', a.source], true)
      try {
        const st = await p.client.request<PiState>({ type: 'get_state' })
        if (!st?.sessionFile || !st.sessionId) throw new Error('pi returned no session')
        return { sessionFile: st.sessionFile, sessionId: st.sessionId }
      } catch (e) {
        throw e instanceof PiError
          ? e
          : new PiError({ message: e instanceof Error ? e.message : 'could not fork session' })
      } finally {
        await closeProc(p)
      }
    },
    /** Idle → `prompt`; running → `prompt` with `streamingBehavior` (default "steer"). */
    async send(file: string, cwd: string, message: string, behavior: 'steer' | 'followUp' = 'steer') {
      crashed.delete(file)
      return { disposition: await prompt(await ensure(file, cwd), message, behavior) }
    },
    /** Chats registers the handler for `piano:chats` / `piano:send_chat` (Pi sits below Chats). */
    setPianoHandler(fn: PianoHandler | undefined) {
      pianoHandler = fn
    },
    /** Like pi's Esc: `clear_queue` then `abort`; returns the cleared queued texts. `killed`: pi did not answer (or its cwd is gone) and was ended. */
    async abort(file: string): Promise<{ cleared: string[]; killed?: true }> {
      const p = procs.get(file)
      if (!p) return { cleared: [] }
      if (cwdGone(p)) {
        const cleared = queuedTexts(p)
        await closeProc(p, 1000)
        return { cleared, killed: true }
      }
      let q: { steering?: string[]; followUp?: string[] } | undefined
      try {
        // Wait for an in-flight dequeue so its re-queued items land in our clear_queue; bounded, so a hung one falls into the kill below.
        if (p.queueOp) {
          let t: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([
              p.queueOp,
              new Promise((_, rej) => {
                t = setTimeout(() => rej(new Error('dequeue did not finish')), o.abortMs ?? 60_000)
              }),
            ])
          } finally {
            clearTimeout(t)
          }
        }
        q = await p.client.request<{ steering?: string[]; followUp?: string[] }>({ type: 'clear_queue' })
        const aborting = p.client.request({ type: 'abort' }, o.abortMs ?? 60_000)
        // pi never tells us when it drops a dialog; editor() and subagent confirms have no signal, so cancel them or they hang.
        await Promise.all(
          p.live.dialogs.map((d) =>
            p.client.send({ type: 'extension_ui_response', id: d.requestId, cancelled: true }).catch(() => {}),
          ),
        )
        clearDialogs(p)
        touch(p)
        pushLive(p)
        await aborting
      } catch {
        if (!p.client.alive) return { cleared: [] }
        const cleared = q ? [...(q.steering ?? []), ...(q.followUp ?? [])] : queuedTexts(p)
        await closeProc(p, 1000)
        return { cleared, killed: true }
      }
      return { cleared: [...(q?.steering ?? []), ...(q?.followUp ?? [])] }
    },
    /** Takes the queued messages back (`clear_queue`) and re-queues all but `pick` (matched by index+text, else first same text). No abort. */
    async dequeue(file: string, pick?: { index: number; text: string }): Promise<{ cleared: string[] }> {
      const p = procs.get(file)
      if (!p || !p.client.alive) return { cleared: [] }
      const op = async (): Promise<string[]> => {
        let q: { steering?: string[]; followUp?: string[] } | undefined
        try {
          q = await p.client.request<{ steering?: string[]; followUp?: string[] }>({ type: 'clear_queue' })
        } catch {
          return queuedTexts(p)
        } // like abort: don't lose the texts
        const all = [
          ...(q?.steering ?? []).map((t) => ({ t, b: 'steer' as const })),
          ...(q?.followUp ?? []).map((t) => ({ t, b: 'followUp' as const })),
        ]
        const at = !pick ? -1 : all[pick.index]?.t === pick.text ? pick.index : all.findIndex((x) => x.t === pick.text)
        const cleared = pick ? (at >= 0 ? [all[at]!.t] : []) : all.map((x) => x.t)
        const rest = pick ? all.filter((_, i) => i !== at) : []
        for (let i = 0; i < rest.length; i++) {
          try {
            await prompt(p, rest[i]!.t, rest[i]!.b, true)
          } catch {
            cleared.push(...rest.slice(i).map((x) => x.t))
            break
          }
        }
        touch(p)
        return cleared
      }
      const run = (p.queueOp ?? Promise.resolve()).then(op, op)
      p.queueOp = run.catch(() => {})
      return { cleared: await run }
    },
    async setModel(file: string, cwd: string, m: ChatModel) {
      const p = await ensure(file, cwd)
      await applyModel(p, m)
      touch(p)
    },
    async state(file: string, cwd: string): Promise<PiState> {
      const p = await ensure(file, cwd)
      const st = await p.client.request<PiState>({ type: 'get_state' })
      touch(p)
      return st
    },
    async setName(file: string, cwd: string, name: string) {
      const p = await ensure(file, cwd)
      await p.client.request({ type: 'set_session_name', name })
      touch(p)
    },
    /** Answers the pending dialog (`extension_ui_response`). */
    async answerDialog(
      file: string,
      r: { requestId: string; value?: string; confirmed?: boolean; cancelled?: boolean },
    ) {
      const p = procs.get(file)
      if (!p || !p.dialogs.has(r.requestId)) throw new PiError({ message: 'No such dialog' })
      const body = r.cancelled
        ? { cancelled: true }
        : r.confirmed !== undefined
          ? { confirmed: r.confirmed }
          : { value: r.value ?? '' }
      await p.client.send({ type: 'extension_ui_response', id: r.requestId, ...body })
      dropDialog(p, r.requestId)
      touch(p)
      pushLive(p)
    },
    /** Live state for `file` (idle default; a crashed process keeps its error until the next send). */
    live: (file: string): ChatLive => structuredClone(procs.get(file)?.live ?? crashed.get(file) ?? emptyLive()),
    queued: (file: string) => structuredClone(procs.get(file)?.queue ?? { steering: [], followUp: [] }),
    /** True while a pi process holds the session (or is starting). */
    has: (file: string) => procs.has(file) || spawning.has(file),
    /** Keeps the process from idle-closing until the returned release runs (idempotent). */
    hold(file: string): () => void {
      holds.set(file, (holds.get(file) ?? 0) + 1)
      let done = false
      return () => {
        if (done) return
        done = true
        const left = (holds.get(file) ?? 1) - 1
        if (left > 0) {
          holds.set(file, left)
          return
        }
        holds.delete(file)
        const p = procs.get(file)
        if (p) touch(p)
      }
    },
    subscribe(file: string, cb: (e: PiEvent) => void) {
      let s = subs.get(file)
      if (!s) subs.set(file, (s = new Set()))
      s.add(cb)
      return () => {
        s.delete(cb)
        if (!s.size) subs.delete(file)
      }
    },
    /** Close the process (stdin EOF) so a foreign append is re-read on the next spawn. */
    async release(file: string) {
      const p = procs.get(file)
      if (p) await closeProc(p)
    },
    /** Resolves true when the pi host is in use. */
    ready,
    hostActive: () => !!host,
    /** Shutdown with the host in use: drop the connections, the children keep running in the host. */
    detachAll() {
      clearInterval(sweeper)
      for (const p of [...procs.values()]) {
        if (!p.host) continue
        p.detached = true
        clearTimeout(p.timer)
        clearDialogs(p)
        procs.delete(p.key!)
        p.host.detach()
      }
    },
    async closeAll() {
      clearInterval(sweeper)
      await Promise.all([...procs.values()].map(closeProc))
    },
    /** `get_available_models`, cached from a short-lived `--no-session` process. */
    async models(): Promise<ModelOption[]> {
      if (modelCache && Date.now() - modelCache.at < (o.modelsTtlMs ?? 600_000)) return modelCache.models
      const p = await startChild(['--mode', 'rpc', '--no-session'], tmpdir(), undefined, true)
      try {
        const d = await p.client.request<{ models: any[] }>({ type: 'get_available_models' })
        const models = (d?.models ?? []).map((m): ModelOption => ({
          provider: m.provider,
          modelId: m.id,
          name: m.name ?? m.id,
          reasoning: !!m.reasoning,
          thinkingLevels: thinkingLevels(m),
          ...(typeof m.contextWindow === 'number' ? { contextWindow: m.contextWindow } : {}),
        }))
        modelCache = { at: Date.now(), models }
        return models
      } finally {
        await closeProc(p)
      }
    },
    /** settings.json defaults (read-only). */
    defaults(): ChatModel | null {
      try {
        const s = JSON.parse(readFileSync(join(o.agentDir, 'settings.json'), 'utf8'))
        if (!s.defaultProvider || !s.defaultModel) return null
        return {
          provider: s.defaultProvider,
          modelId: s.defaultModel,
          ...(s.defaultThinkingLevel ? { thinkingLevel: s.defaultThinkingLevel } : {}),
        }
      } catch {
        return null
      }
    },
    /** `compaction.enabled` from settings.json (default true). */
    autoCompact(): boolean {
      // shortcut: global settings only, ignores project .pi/settings.json; upgrade if a project overrides it
      try {
        return JSON.parse(readFileSync(join(o.agentDir, 'settings.json'), 'utf8')).compaction?.enabled ?? true
      } catch {
        return true
      }
    },
    /** Title + icon via `pi -p` (the selected title model, else the cheapest). Writes nothing and never spawns an RPC process. */
    async suggestTitle(a: { user: string; current?: ChatModel | null }): Promise<{ title?: string; icon?: string }> {
      const models = await api.models()
      const selected = o.titleModel?.()
      const model =
        selected && models.some((m) => m.provider === selected.provider && m.modelId === selected.modelId)
          ? selected
          : pickCheapModel(models, a.current)
      const prompt = `<conversation>\n<user>\n${a.user.slice(0, 2000)}\n</user>\n</conversation>\n\nReply with the JSON object only.`
      const out = await oneShot([
        '-p',
        '--no-session',
        '--no-tools',
        '--no-skills',
        '--no-context-files',
        '--no-prompt-templates',
        '--no-mcp',
        '--system-prompt',
        TITLE_SYSTEM,
        '--thinking',
        'off',
        ...(model ? ['--model', `${model.provider}/${model.modelId}`] : []),
        prompt,
      ])
      const { title, icon } = parseTitleIcon(out)
      return { ...(title ? { title } : {}), ...(icon ? { icon } : {}) }
    },
    /** `suggestTitle`, then `set_session_name` only while still unnamed. Uses the live process only; never spawns. */
    async autoTitle(a: {
      file: string
      cwd: string
      user: string
      current?: ChatModel | null
    }): Promise<{ title?: string; icon?: string } | undefined> {
      const named = async () => {
        const p = procs.get(a.file)
        return p ? !!(await p.client.request<PiState>({ type: 'get_state' })).sessionName : true // gone: give up
      }
      if (await named()) return undefined
      const res = await api.suggestTitle(a)
      const { title, icon } = res
      if (!title) return icon ? res : undefined
      // A `/name` typed meanwhile wins (icon still kept).
      if (await named()) return icon ? { icon } : undefined
      await procs.get(a.file)!.client.request({ type: 'set_session_name', name: title })
      return res
    },
  }

  /** `pi -p ...` in a throwaway cwd; stdout on success. */
  const oneShot = (args: string[], timeoutMs = 90_000) =>
    new Promise<string>((resolve, reject) => {
      const dir = mkdtempSync(join(tmpdir(), 'piano-title-'))
      const child = spawn(o.piBin, args, {
        cwd: dir,
        env: childEnv(o.env ?? process.env),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      child.stdout.on('data', (c) => {
        out += c
      })
      const t = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
      const done = (f: () => void) => {
        clearTimeout(t)
        rmSync(dir, { recursive: true, force: true })
        f()
      }
      child.once('error', (e) => done(() => reject(new PiError({ message: e.message }))))
      child.once('close', (code) =>
        done(() => (code === 0 ? resolve(out) : reject(new PiError({ message: `title run exited with ${code}` })))),
      )
    })

  return api
}

export type PiApi = ReturnType<typeof makePi>

export class Pi extends Context.Service<Pi, PiApi>()('piano/services/Pi') {
  static readonly layer = Layer.effect(
    Pi,
    Effect.gen(function* () {
      const { piBin, dataDir } = yield* AppConfig
      const trust = yield* Trust
      const projects = yield* Projects
      const agents = yield* Agents
      const config = yield* PiConfig
      const extension = join(process.cwd(), 'pi-ext', 'piano.ts')
      const script = join(process.cwd(), 'pi-host', 'host.mjs')
      const sock = () => join(dataDir, `pi-host-${hostVersion(script).slice(0, 12)}.sock`)
      const pi = makePi({
        piBin,
        ...(existsSync(script)
          ? {
              host: {
                socket: sock(),
                socketFor: sock,
                script,
                piBin,
                log: join(dataDir, 'pi-host.log'),
              },
            }
          : {}),
        ...(existsSync(extension)
          ? { ext: { extension, targets: () => Effect.runPromise(listTargets(projects, agents)) } }
          : {}),
        agentDir: defaultAgentDir(),
        titleModel: () => config.piano.get().titleModel,
        agentArgs: (cwd) => Effect.runPromise(agents.spawnArgs(cwd)),
        trust: { check: (c) => Effect.runPromise(trust.check(c)) },
      })
      const ok = yield* Effect.promise(() =>
        Promise.race([pi.ready, new Promise<undefined>((r) => setTimeout(r, 3000, undefined))]),
      )
      if (ok === undefined) console.error('[piano] pi host is slow to start; requests wait for it')
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          pi.detachAll()
          await pi.closeAll()
        }),
      )
      return Pi.of(pi)
    }),
  )
}

/** Promise → Effect with typed errors. `TrustRequired` passes through (API: 409 `trust_required`). */
export const piEffect = <A>(f: () => Promise<A>): Effect.Effect<A, PiError | TrustRequired> =>
  Effect.tryPromise({
    try: f,
    catch: (e) =>
      e instanceof TrustRequired || e instanceof PiError
        ? e
        : new PiError({ message: e instanceof Error ? e.message : 'pi error' }),
  })
