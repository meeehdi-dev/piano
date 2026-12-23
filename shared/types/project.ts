/** DTOs shared by the projects API (server/api/projects/**) and the UI. */

/** A registered folder. URL id = encodeURIComponent(path). */
export interface Project {
  path: string
  name: string
  icon: string | null
  position: number
  /** Folder is a git top-level (set at add time, upgraded on read after `git init`): git status, worktrees and fetch apply only then. */
  git: boolean
}
export interface ProjectCreate {
  path: string
  name?: string
  icon?: string | null
} // POST /api/projects → Project
export interface ProjectPatch {
  name?: string
  icon?: string | null
} // PATCH /api/projects/:id → Project
export interface ProjectReorder {
  paths: string[]
} // PUT /api/projects/order → { ok: true }; every path once

/** GET /api/fs/list */
export interface DirEntry {
  name: string
  path: string
  isRepo: boolean
}
export interface DirListing {
  path: string
  parent: string | null
  isRepo: boolean
  entries: DirEntry[]
  truncated: boolean
}

/** `branch` of a worktree or checkout with a detached HEAD (the space makes it an invalid git ref name). */
export const DETACHED = '(detached HEAD)'

/** GET /api/git-status/branches: one local branch; `worktree` = a different worktree has it open. */
export interface GitBranch {
  name: string
  current?: true
  worktree?: true
}
/** GET /api/git-status: uncommitted change counts per cwd (display only). */
export interface GitStat {
  files: number
  added: number
  removed: number
  untracked: number
  /** Commits vs the local upstream ref; present only when the branch has an upstream. */
  ahead?: number
  behind?: number
  /** Checked-out branch (or `DETACHED`). */
  branch?: string
  /** Short HEAD sha; only when HEAD is detached. */
  sha?: string
  /** Worktree branch fully merged into the repo's main-checkout branch (display only). */
  merged?: true
}
/** GET /api/worktrees: every worktree of a git project (also removed ones: `missing`). */
export interface Worktree {
  cwd: string
  project: string
  branch: string
  /** Short HEAD sha; only when detached. */
  sha?: string
  missing?: true
}
/** GET /api/git-status/commits: one commit of the unpushed range, worktree-only range, or behind-upstream range (`?behind=1`); `at` is ms (display only). */
export interface GitCommit {
  sha: string
  subject: string
  author: string
  at: number
}
/** GET /api/git-status/files: one changed file vs HEAD (display only). */
export interface GitFileStat {
  path: string
  added: number
  removed: number
  binary?: boolean
  untracked?: boolean
}
