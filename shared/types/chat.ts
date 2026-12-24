/** DTOs shared by the chats API (server/api/chats/**) and the chat UI. Chat id = pi session id. */

/** Compact view of one `subagent` run (live events and session files). */
export interface SubagentView {
  agent: string
  source: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'aborted'
  step?: number
  task: string
  sessionFile?: string
  error?: string
  items: Array<
    | { type: 'text'; text: string }
    | { type: 'thinking'; text: string }
    | Omit<Extract<ChatPart, { type: 'tool' }>, 'agents' | 'diff' | 'partial'>
  >
  usage?: {
    turns: number
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    cost: number
    contextTokens: number
  }
  model?: string
}

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | {
      type: 'tool'
      id: string
      name: string
      args: unknown
      result?: string
      isError?: boolean
      partial?: string
      agents?: SubagentView[]
      /** pi `edit` details.diff (numbered diff text). */ diff?: string
    }
  /** Compaction / branch summary, shown muted. */
  | { type: 'note'; text: string }

export interface ChatMessage {
  /** pi entry id. */
  id: string
  /** Position on the active branch (ascending = chronological). */
  seq: number
  role: 'user' | 'assistant'
  parts: ChatPart[]
  /** Epoch ms. */
  createdAt: number
  /** Present when the model's answer failed (provider error). */
  error?: string
}

/** Pending extension dialog (pi rpc-extension-ui). */
export interface ChatDialog {
  requestId: string
  method: 'select' | 'confirm' | 'input' | 'editor'
  title: string
  message?: string
  options?: string[]
  placeholder?: string
  prefill?: string
  /** `questionnaire` tool: one form card (see PLAN.md Decisions). */
  questionnaire?: {
    questions: {
      id: string
      prompt: string
      options?: { label: string; description?: string; recommended?: true }[]
      allowOther: boolean
      placeholder?: string
    }[]
  }
  /** `send_chat` tool: confirm card when a thread went over the hop cap (chat = target id). */
  sendChat?: { chat: string; title: string; place: string; text: string }
}

/** A chat as the `send_chat` tool lists it. */
export interface ChatRef {
  id: string
  title: string
  place: string
  status: ChatStatus
  active: boolean
  updatedAt: number
}

/** A place the `new_chat` tool can start a chat in. */
export interface ChatTarget {
  id: string
  label: string
  kind: 'agent' | 'project'
  cwd: string
}

export interface ChatLive {
  /** Streamed partial answer so far (empty when idle). */
  text: string
  thinking?: string
  /** Tool calls streamed so far in the running turn. */
  tools: Array<Extract<ChatPart, { type: 'tool' }>>
  status: 'idle' | 'running' | 'error'
  /** Set when status is 'error': why the last run ended without an answer. */
  error?: string
  /** Pending extension dialogs, oldest first. */
  dialogs: ChatDialog[]
  /** Extension status lines by key (ANSI stripped). */
  statuses: Record<string, string>
  /** Extension widgets by key (ANSI stripped). */
  widgets: Record<string, { lines: string[]; placement: 'aboveEditor' | 'belowEditor' }>
}

export type ChatStatus = 'idle' | 'running' | 'blocked' | 'done'
/** A chat's model; `thinkingLevel` absent = the model's default. */
export interface ChatModel {
  provider: string
  modelId: string
  thinkingLevel?: string
}
/** GET /api/models item. */
export interface ModelOption {
  provider: string
  modelId: string
  name: string
  reasoning: boolean
  thinkingLevels: string[]
  contextWindow?: number
}

/** GET /api/models */
export interface ModelsResponse {
  models: ModelOption[]
  defaults: ChatModel | null
}

export interface ChatSummary {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  status: ChatStatus
  icon?: string
  cwd: string
  /** Worktree branch (worktree chats only). */
  branch?: string
  /** The worktree folder no longer exists. */
  missing?: true
  /** Project path; set for chats in the project folder or one of its worktrees. */
  project?: string
  /** Agent id (set by the server for agent chats). */
  agent?: string
  /** In the active list (piano UI state: set on create/send, cleared by `DELETE /api/chats/:id/active`). */
  active?: true
  /** A shell runs for this chat. */
  terminal?: true
}

/** SSE frames of `GET /api/chats/:id/terminal`: event name = `type`, data = the whole object. */
export type TerminalEvent =
  /** First frame of a connection to a running shell: old output (empty for a new shell). */
  | { type: 'replay'; data: string }
  | { type: 'data'; data: string }
  /** Last frame: the shell ended or none runs. `error` = it could not start or failed at once. */
  | { type: 'exit'; error?: string }

/** Body of `POST /api/chats/:id/terminal`. `data` may be '' (size only). */
export interface TerminalInput {
  data: string
  cols: number
  rows: number
}

export interface ChatDetail {
  id: string
  title: string
  cwd: string
  model: ChatModel | null
  /** Context tokens used (null = unknown, e.g. just compacted) and whether pi auto-compacts. */
  context: { tokens: number | null; autoCompact: boolean }
  /** Project this chat's cwd belongs to, if any. */
  project?: { path: string; name: string; icon: string | null; git: boolean }
  /** Agent id when the chat's cwd is an agent's folder. */
  agent?: string
  /** The chat's past user prompts, newest first (de-duplicated, capped): the ArrowUp history. */
  prompts: string[]
}

/** GET /api/chats/:id/entries */
export interface ChatEntriesPage {
  /** Oldest first. */
  messages: ChatMessage[]
  hasMore: boolean
  /** Pass as `before` (a `seq`) to load older messages. Absent when the page is empty. */
  before?: number
}

/** SSE `event: update` payload. */
export interface ChatUpdate {
  /** Messages newer than anything sent on this connection. */
  messages: ChatMessage[]
  live: ChatLive
  /** Highest `seq` seen. Reconnect with `?since=<cursor>`. */
  cursor: number
  /** True on branch change / file rewrite: replace local messages with `messages`. */
  reset?: true
  /** Same status as the sidebar list. */
  status?: ChatStatus
  /** Texts queued behind the running turn (steer + follow-up), piano-owned only. */
  queued?: string[]
  /** pi process is running for this chat (keep-alive marker). */
  alive?: true
  /** Extension `notify` calls since the previous frame. */
  notify?: Array<{ message: string; notifyType: 'info' | 'warning' | 'error' }>
}
