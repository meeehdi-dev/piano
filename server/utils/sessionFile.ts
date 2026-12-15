import { open, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { subagentView } from './subagent'
import { toolDiff } from './toolDiff'
import type { ChatMessage, ChatModel, ChatPart } from '../../shared/types/chat'

// Reads pi session files (docs/session-format.md). Read-only: piano never writes these.

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
type ToolPart = Extract<ChatPart, { type: 'tool' }>

/** First non-blank line, trimmed, max 80 chars: the placeholder title of an unnamed chat. */
/** Drops the leading `[from <#chat:…]` line piano puts before agent-sent messages, so it never becomes a title. */
export const stripFrom = (t: string) => t.replace(/^\s*\[from <#chat:[^\n]*\]\s*\n/, '')
export const firstLine = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
    ?.slice(0, 80) ?? ''

interface SessionEntry extends Json {
  type: string
  id: string
  parentId: string | null
  timestamp: string
}
interface SessionHeader {
  id: string
  cwd: string
  timestamp: string
  /** The whole first line, to detect a rewrite. */ raw: string
}

/** Parsed file state. Treat as immutable; `refreshIndex` returns a new one. */
export interface SessionIndex {
  /** From stat. */
  size: number
  mtimeMs: number
  /** Bytes consumed = up to and including the last LF. A partial last line stays unconsumed. */
  offset: number
  header?: SessionHeader
  /** Non-header entries in file order (last = pi's leaf). */
  entries: SessionEntry[]
}

export interface SessionInfo {
  id: string
  file: string
  cwd: string
  /** Latest `session_info` name, if any. */
  name?: string
  /** Name, else the first user text (≤ 80 chars), else 'New chat'. */
  title: string
  model: ChatModel | null
  /** Epoch ms. */
  createdAt: number
  /** Timestamp of the last entry in the file. */
  updatedAt: number
  /** Timestamp of the last assistant message on the active branch. */
  lastAssistantAt?: number
  /** Context tokens per pi's last valid assistant usage on the active branch; null after a compaction with no reply yet. */
  contextTokens: number | null
}

export interface SessionView {
  /** Active branch, root → leaf. */
  path: SessionEntry[]
  /** `seq` is 1-based on the active branch. */
  messages: ChatMessage[]
  info: Omit<SessionInfo, 'file'> | null
}

/** `PI_CODING_AGENT_DIR` trimmed, `~` expanded; undefined when unset/blank. */
export const envAgentDir = (env: NodeJS.ProcessEnv = process.env) =>
  env.PI_CODING_AGENT_DIR?.trim().replace(/^~(?=$|\/)/, env.HOME || homedir()) || undefined

export const defaultSessionsRoot = () => join(envAgentDir() ?? join(homedir(), '.pi', 'agent'), 'sessions')

/** Same encoding as pi (`getDefaultSessionDirPath`): lossy, so callers must check the header cwd. */
export const sessionDirName = (cwd: string) =>
  `--${resolve(cwd)
    .replace(/^[/\\]/, '')
    .replace(/[/\\:]/g, '-')}--`

const emptyIndex = (): SessionIndex => ({ size: 0, mtimeMs: 0, offset: 0, entries: [] })

/** Appends the complete lines of `buf` (bytes starting at `index.offset`). Bad lines are skipped, like pi. */
const appendChunk = (index: SessionIndex, buf: Buffer): SessionIndex => {
  const last = buf.lastIndexOf(0x0a)
  if (last < 0) return index
  let header = index.header
  const entries = index.entries.slice()
  for (const line of buf
    .subarray(0, last + 1)
    .toString('utf8')
    .split('\n')) {
    if (!line.trim()) continue
    let o: Json
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (!o || typeof o !== 'object' || typeof o.type !== 'string') continue
    if (o.type === 'session') {
      if (!header && entries.length === 0 && typeof o.id === 'string' && typeof o.cwd === 'string') {
        header = { id: o.id, cwd: o.cwd, timestamp: String(o.timestamp ?? ''), raw: line }
      }
    } else if (typeof o.id === 'string') entries.push(o as SessionEntry)
  }
  return { ...index, header, entries, offset: index.offset + last + 1 }
}

export const parseSession = (text: string): SessionIndex => {
  const buf = Buffer.from(text)
  return { ...appendChunk(emptyIndex(), buf), size: buf.length }
}

export interface Refreshed {
  index: SessionIndex
  changed: boolean
  shrunk: boolean
}

const sameHead = async (fh: Awaited<ReturnType<typeof open>>, prev: SessionIndex) => {
  const n = Math.min(prev.offset, 4096)
  const b = Buffer.alloc(n)
  const { bytesRead } = await fh.read(b, 0, n, 0)
  const nl = b.subarray(0, bytesRead).indexOf(0x0a)
  const last = Buffer.alloc(1)
  await fh.read(last, 0, 1, prev.offset - 1)
  if (last[0] !== 0x0a) return false
  if (!prev.header) return true
  if (nl < 0) return false
  return b.subarray(0, nl).toString('utf8') === prev.header.raw
}

/** Cheap by (size, mtime). Growth → parse appended bytes only; shrink or same-size rewrite → full reparse. */
export const refreshIndex = async (file: string, prev?: SessionIndex): Promise<Refreshed> => {
  const st = await stat(file)
  if (prev && st.size === prev.size && st.mtimeMs === prev.mtimeMs)
    return { index: prev, changed: false, shrunk: false }
  const fh = await open(file, 'r')
  try {
    let grew = !!prev && st.size > prev.size
    // Growth may be a rewrite: the first line must be the stored header and the byte before `offset` a LF.
    if (grew && prev!.offset > 0 && !(await sameHead(fh, prev!))) grew = false
    const base = grew ? prev! : emptyIndex()
    const buf = Buffer.alloc(st.size - base.offset)
    const { bytesRead } = await fh.read(buf, 0, buf.length, base.offset)
    const index = { ...appendChunk(base, buf.subarray(0, bytesRead)), size: st.size, mtimeMs: st.mtimeMs }
    return { index, changed: true, shrunk: !!prev && (st.size < prev.size || (st.size > prev.size && !grew)) }
  } finally {
    await fh.close()
  }
}

const text = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((b) => b?.type === 'text')
          .map((b) => String(b.text ?? ''))
          .join('')
      : ''

const ts = (s: unknown) => {
  const n = Date.parse(String(s))
  return Number.isNaN(n) ? 0 : n
}

/** Active branch: walk `parentId` from the last entry (pi's `_buildIndex` leaf). */
const activePath = (entries: SessionEntry[]): SessionEntry[] => {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const path: SessionEntry[] = []
  const seen = new Set<string>()
  for (let e = entries.at(-1); e && !seen.has(e.id); e = e.parentId ? byId.get(e.parentId) : undefined) {
    seen.add(e.id)
    path.push(e)
  }
  return path.reverse()
}

const note = (e: SessionEntry, t: string, toolId?: string): ChatMessage => ({
  id: e.id,
  seq: 0,
  role: 'assistant',
  parts: [{ type: 'note', text: t, ...(toolId ? { toolId } : {}) }],
  createdAt: ts(e.timestamp),
})

const toMessages = (path: SessionEntry[]): ChatMessage[] => {
  const out: ChatMessage[] = []
  const tools = new Map<string, ToolPart>()
  for (const e of path) {
    if (e.type === 'compaction' || e.type === 'branch_summary') {
      if (typeof e.summary === 'string' && e.summary) out.push(note(e, e.summary))
    } else if (e.type === 'custom_message') {
      const t = text(e.content)
      const d = e.details as Json | undefined
      const key = d?.jobKey ?? t.match(/^Background subagent job (\S+) finished/)?.[1]
      const p = e.customType === 'subagent-result' && Array.isArray(d?.results) ? tools.get(String(key)) : undefined
      if (p?.name === 'subagent') {
        p.agents = subagentView('subagent', d, p.id)
        p.isError = d?.isError === true
        p.result = [p.result, t.replace(/^[^\n]*\n\s*/, '')].filter(Boolean).join('\n\n')
        out.push(note(e, `Background job finished ${p.isError ? '✗' : '✓'}`, p.id))
      } else if (e.display === true && t) out.push(note(e, t))
    } else if (e.type === 'message' && e.message) {
      const m = e.message as Json
      if (m.role === 'user') {
        const t = text(m.content)
        if (t)
          out.push({ id: e.id, seq: 0, role: 'user', parts: [{ type: 'text', text: t }], createdAt: ts(e.timestamp) })
      } else if (m.role === 'assistant') {
        const parts: ChatPart[] = []
        for (const b of Array.isArray(m.content) ? m.content : []) {
          if (b?.type === 'text' && b.text) parts.push({ type: 'text', text: b.text })
          else if (b?.type === 'thinking' && b.thinking) parts.push({ type: 'reasoning', text: b.thinking })
          else if (b?.type === 'toolCall') {
            const p: ToolPart = { type: 'tool', id: String(b.id), name: String(b.name), args: b.arguments }
            tools.set(p.id, p)
            parts.push(p)
          }
        }
        const error = m.stopReason === 'error' ? String(m.errorMessage || 'Error') : undefined
        if (parts.length || error) {
          out.push({
            id: e.id,
            seq: 0,
            role: 'assistant',
            parts,
            createdAt: ts(e.timestamp),
            ...(error ? { error } : {}),
          })
        }
      } else if (m.role === 'toolResult') {
        const p = tools.get(String(m.toolCallId))
        if (p) {
          p.result = text(m.content)
          p.isError = m.isError === true
          const diff = toolDiff(m.details)
          if (diff) p.diff = diff
          const agents = subagentView(p.name, m.details, p.id)
          if (agents) p.agents = agents
        }
      }
    }
  }
  return out.map((m, i) => ({ ...m, seq: i + 1 }))
}

/** pi's `getLastAssistantUsage` + `calculateContextTokens`; a compaction with no valid reply after it = unknown. */
const contextTokensOf = (path: SessionEntry[]): number | null => {
  for (let i = path.length - 1; i >= 0; i--) {
    const e = path[i]!
    if (e.type === 'compaction') return null
    const m = e.type === 'message' ? e.message : undefined
    if (m?.role !== 'assistant' || m.stopReason === 'aborted' || m.stopReason === 'error' || !m.usage) continue
    const u = m.usage
    const n =
      Number(u.totalTokens) ||
      (Number(u.input) || 0) + (Number(u.output) || 0) + (Number(u.cacheRead) || 0) + (Number(u.cacheWrite) || 0)
    if (n > 0) return n
  }
  return 0
}

const infoOf = (index: SessionIndex, path: SessionEntry[], messages: ChatMessage[]): SessionView['info'] => {
  const h = index.header
  if (!h) return null
  let name: string | undefined
  for (let i = index.entries.length - 1; i >= 0; i--) {
    if (index.entries[i]!.type === 'session_info') {
      name = String(index.entries[i]!.name ?? '').trim() || undefined
      break
    }
  }
  let model: ChatModel | null = null
  let thinking: string | undefined
  let lastAssistantAt: number | undefined
  let fallback: ChatModel | null = null
  for (const e of path) {
    if (e.type === 'model_change') model = { provider: String(e.provider), modelId: String(e.modelId) }
    else if (e.type === 'thinking_level_change') thinking = String(e.thinkingLevel)
    else if (e.type === 'message' && e.message?.role === 'assistant') {
      lastAssistantAt = ts(e.timestamp)
      if (e.message.provider && e.message.model)
        fallback = { provider: String(e.message.provider), modelId: String(e.message.model) }
    }
  }
  model ??= fallback
  const first = messages.find((m) => m.role === 'user')?.parts[0]
  const firstText = first?.type === 'text' ? firstLine(stripFrom(first.text)) : ''
  return {
    id: h.id,
    cwd: h.cwd,
    ...(name ? { name } : {}),
    title: name || firstText || 'New chat',
    model: model && thinking ? { ...model, thinkingLevel: thinking } : model,
    createdAt: ts(h.timestamp),
    updatedAt: ts(index.entries.at(-1)?.timestamp ?? h.timestamp),
    ...(lastAssistantAt ? { lastAssistantAt } : {}),
    contextTokens: contextTokensOf(path),
  }
}

const views = new WeakMap<SessionIndex, SessionView>()

export const viewOf = (index: SessionIndex): SessionView => {
  let v = views.get(index)
  if (!v) {
    const path = activePath(index.entries)
    const messages = toMessages(path)
    v = { path, messages, info: infoOf(index, path, messages) }
    views.set(index, v)
  }
  return v
}

/**
 * What a follower must be told after `prev` → `next`. `reset` when the active branch is no longer an extension
 * of the old one (other writer's branch became the leaf) or the file shrank. Otherwise `changed` = new messages
 * plus older ones that differ (a tool result arrives after its assistant message). Full-JSON compare is O(n) per
 * file change; fine for one followed file.
 */
export const diffViews = (prev: SessionView | undefined, next: SessionView, shrunk = false) => {
  const reset = !prev || shrunk || prev.path.some((e, i) => next.path[i]?.id !== e.id)
  if (reset) return { reset: !!prev, changed: next.messages }
  const old = new Map(prev.messages.map((m) => [m.id, JSON.stringify(m)]))
  return { reset: false, changed: next.messages.filter((m) => old.get(m.id) !== JSON.stringify(m)) }
}

export const pageOf = (messages: ChatMessage[], before?: number, limit = 50) => {
  const older = before === undefined ? messages : messages.filter((m) => m.seq < before)
  const slice = older.slice(-limit)
  return { messages: slice, hasMore: older.length > slice.length, ...(slice.length ? { before: slice[0]!.seq } : {}) }
}

/** `*.jsonl` files in a session dir; a missing dir is empty. */
export const listFiles = async (dir: string): Promise<string[]> => {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => join(dir, f))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}

const exists = (f: string) =>
  stat(f).then(
    () => true,
    () => false,
  )
const real = (f: string) => realpath(f).catch(() => f)

/** Child session files of a call, like the subagent extension finds them. */
const childFiles = async (parent: string, cwd: string, p: ToolPart, a: Json): Promise<string[]> => {
  const dir = dirname(parent)
  if (a.session) {
    // Same rule as the extension: a resumed child must sit one level below the parent's dir.
    const f = await real(resolve(cwd, String(a.session)))
    return f.endsWith('.jsonl') && dirname(dirname(f)) === (await real(dir)) ? [f] : []
  }
  const count = Math.min(Number(a.chain?.length || a.tasks?.length || 1), 50)
  const name = `${p.id.replace(/[^\w.-]/g, '_')}-`
  const own = join(dir, basename(parent, '.jsonl'))
  let sibs: string[] | undefined // read at most once per call
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    let found = join(own, `${name}${i}.jsonl`)
    if (!(await exists(found))) {
      // After /fork or /clone the parent file changes, so also look in sibling child dirs.
      sibs ??= (await readdir(dir, { withFileTypes: true }).catch(() => []))
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
      for (const d of sibs) {
        const c = join(dir, d, `${name}${i}.jsonl`)
        if (await exists(c)) {
          found = c
          break
        }
      }
    }
    out.push(found)
  }
  return out
}

/** Loads a child file's index through the caller's cache; throws when unreadable. */
export type LoadIndex = (file: string) => Promise<SessionIndex>

const childResult = async (load: LoadIndex, file: string, agent: string, task: string, step?: number) => {
  let index: SessionIndex
  try {
    index = await load(file)
  } catch {
    return undefined
  }
  const v = viewOf(index)
  const msgs = v.path.flatMap((e) => (e.type === 'message' && e.message ? [e.message as Json] : []))
  const last = msgs.findLast((m) => m.role === 'assistant')
  // shortcut: an unfinished child reads as 'aborted'; fine as live state overrides it in piano, wrong only if pi runs the chat outside piano
  const status = last?.stopReason === 'stop' ? 'completed' : last?.stopReason === 'error' ? 'failed' : 'aborted'
  const model = v.info?.model
  return { agent, task, status, messages: msgs, ...(step ? { step } : {}), ...(model ? { model: model.modelId } : {}) }
}

/**
 * Subagent calls with no toolResult (pi killed mid-call) get `agents` rebuilt from the children's own session
 * files. Returns new objects only where changed: `view` is WeakMap-cached and must not be mutated.
 */
export const withOrphanAgents = async <V extends { messages: ChatMessage[]; info: SessionView['info'] }>(
  file: string,
  view: V,
  load: LoadIndex,
): Promise<V> => {
  const orphan = (p: ChatPart): p is ToolPart => p.type === 'tool' && p.name === 'subagent' && p.result === undefined
  let changed = false
  const messages = await Promise.all(
    view.messages.map(async (m) => {
      if (!m.parts.some(orphan)) return m
      const parts = await Promise.all(
        m.parts.map(async (p) => {
          if (!orphan(p)) return p
          const a: Json = p.args && typeof p.args === 'object' ? (p.args as Json) : {}
          const files = await childFiles(file, view.info?.cwd ?? dirname(file), p, a)
          const results = (
            await Promise.all(
              files.map((f, i) =>
                childResult(
                  load,
                  f,
                  String(a.chain?.[i]?.agent ?? a.tasks?.[i]?.agent ?? a.agent ?? ''),
                  String(a.chain?.[i]?.task ?? a.tasks?.[i]?.task ?? a.task ?? ''),
                  a.chain?.length ? i + 1 : undefined,
                ),
              ),
            )
          ).filter((r) => r !== undefined)
          const agents = subagentView('subagent', { results }, p.id)
          if (!agents?.length) return p
          changed = true
          return { ...p, agents }
        }),
      )
      return { ...m, parts }
    }),
  )
  return changed ? { ...view, messages } : view
}
