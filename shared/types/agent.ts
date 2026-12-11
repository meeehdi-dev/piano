/** DTOs shared by the agents API (server/api/agents/**) and the UI. An agent = name + icon + working folder; its AGENTS.md is the prompt. */
export interface Agent {
  /** a uuid (`general` for the one seeded for the Chats folder). */
  id: string
  name: string
  icon: string | null
  /** Canonical working folder. */
  cwd: string
  createdAt?: number
  updatedAt?: number
}

/** POST /api/agents. No `cwd` = a new folder `<DATA_DIR>/agents/<slug-of-name>`. */
export interface AgentCreate { name: string; icon?: string | null; cwd?: string; instructions?: string }
/** PATCH /api/agents/:id */
export interface AgentPatch { name?: string; icon?: string | null }
