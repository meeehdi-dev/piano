/** DTOs shared by the agents API (server/api/agents/**) and the UI. An agent = name + icon + working folder; its AGENTS.md is the prompt. */
export interface Agent {
  /** `general` for the built-in agent, else a uuid. */
  id: string
  name: string
  icon: string | null
  /** Canonical working folder (General: the Chats folder). */
  cwd: string
  /** The built-in General agent: not stored, cannot be edited or deleted. */
  builtin: boolean
  createdAt?: number
  updatedAt?: number
}

/** POST /api/agents. No `cwd` = a new folder `<DATA_DIR>/agents/<slug-of-name>`. */
export interface AgentCreate { name: string; icon?: string | null; cwd?: string; instructions?: string }
/** PATCH /api/agents/:id */
export interface AgentPatch { name?: string; icon?: string | null }
