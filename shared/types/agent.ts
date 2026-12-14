/** DTOs shared by the agents API (server/api/agents/**) and the UI. An agent = a pi agent file `<agentDir>/agents/<id>.md`. */
export type AgentMode = 'primary' | 'subagent'
/** <agentDir>/agents/<id>.md (pi subagent format + piano's icon/cwd/mode). */
export interface Agent {
  id: string // file stem (= name for files piano writes)
  name: string
  description: string
  mode: AgentMode // missing (or the legacy 'all') in the file = 'primary'
  icon: string | null
  cwd: string | null // frontmatter value; null = default folder
  folder: string // effective canonical working folder (cwd ?? DATA_DIR/agents/<id>)
  model: string | null // 'provider/modelId[:thinking]'
  tools: string[] | null // null = pi defaults
  instructions: string // <folder>/AGENTS.md ('' when missing); pi loads it natively
  body: string // the agent file's body (the subagent-extension prompt)
  file: string // absolute path
  readOnly?: string // reason: symlinked or Claude-format file; piano never writes it
  error?: string // unreadable / missing name or description: listed, never in the sidebar
}
/** POST /api/agents (creates <name>.md; 400 if it exists) and PUT /api/agents/:id (replaces the managed keys + body; a new name renames the file). */
export interface AgentInput {
  name: string
  description: string
  mode?: AgentMode
  icon?: string | null
  cwd?: string | null
  model?: string | null
  tools?: string[] | null
  instructions?: string // undefined leaves <folder>/AGENTS.md untouched
  body?: string // undefined leaves the agent file's body untouched
}
export const isSidebarAgent = (a: Agent) => !a.error && a.mode !== 'subagent'
