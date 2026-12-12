/** DTOs shared by the projects API (server/api/projects/**) and the UI. */

/** A registered folder. URL id = encodeURIComponent(path). */
export interface Project { path: string; name: string; icon: string | null; position: number
  /** Folder is a git top-level (set at add time): git status, worktrees and fetch apply only then. */
  git: boolean }
export interface ProjectCreate { path: string; name?: string; icon?: string | null }  // POST /api/projects → Project
export interface ProjectPatch { name?: string; icon?: string | null }                   // PATCH /api/projects/:id → Project
export interface ProjectReorder { paths: string[] }                                     // PUT /api/projects/order → { ok: true }; every path once
export interface MkdirRequest { parent: string; name: string }                          // POST /api/fs/mkdir → { path: string }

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
/** GET /api/worktrees: every worktree of a git project (also removed ones: `missing`). */
export interface Worktree { cwd: string; project: string; branch: string; missing?: true }
/** GET /api/git-status/files: one changed file vs HEAD (display only). */
export interface GitFileStat { path: string; added: number; removed: number; binary?: boolean; untracked?: boolean }
