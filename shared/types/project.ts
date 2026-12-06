/** DTOs shared by the projects API (server/api/projects/**) and the UI. */

/** A herdr worktree of a repo (herdr owns the path). */
export interface Worktree { path: string; branch: string; workspaceId?: string }

export interface ProjectRepo { path: string; name: string; worktrees: Worktree[] }

export interface Project { id: string; name: string; createdAt: number; updatedAt: number; repos: ProjectRepo[] }

/** GET /api/status */
export interface PianoStatus { pi: { version: string }; herdr: 'online' | 'offline' }
