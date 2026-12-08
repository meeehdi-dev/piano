/** DTOs shared by the projects API (server/api/projects/**) and the UI. */

export interface ProjectRepo { path: string; name: string }

export interface Project { id: string; name: string; createdAt: number; updatedAt: number; icon: string | null; repos: ProjectRepo[]
  /** The project's own folder `<DATA_DIR>/projects/<id>` (project-level chats run here; created on first use). */
  cwd: string
}

/** GET /api/status */
export interface PianoStatus { pi: { version: string; found?: boolean }; chatsCwd?: string
  /** Newest Claude rate-limit reading across piano's chats. `pct` 0-100, times in epoch ms. */
  limits?: { at: number; fiveHour?: { pct: number; resetsAt: number }; sevenDay?: { pct: number; resetsAt: number } }
}

/** GET /api/fs/list */
export interface DirEntry { name: string; path: string; isRepo: boolean }
export interface DirListing { path: string; parent: string | null; isRepo: boolean; entries: DirEntry[]; truncated: boolean }

/** GET /api/git-status: uncommitted change counts per cwd (display only). */
export interface GitStat { files: number; added: number; removed: number; untracked: number
  /** Commits vs the local upstream ref; present only when the branch has an upstream. */
  ahead?: number; behind?: number
  /** Checked-out branch (or `detached`). */
  branch?: string
  /** Worktree branch fully merged into the repo's main-checkout branch (display only). */
  merged?: true }
/** POST /api/git-status/sync */
export interface GitSyncResult { pulled: number; pushed: number }
/** GET /api/git-status/files: one changed file vs HEAD (display only). */
export interface GitFileStat { path: string; added: number; removed: number; binary?: boolean; untracked?: boolean }
