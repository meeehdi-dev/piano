import { Effect } from 'effect'
import { resolve } from 'node:path'
import type { ChatTarget } from '../../shared/types/chat'
import type { Agent } from '../../shared/types/agent'
import type { Project } from '../../shared/types/project'

/**
 * Where the `new_chat` tool may start a chat: General, agents, then per project its folder and its repos.
 * No worktrees (each holds exactly one chat) and no git calls.
 */
export const listTargets = <E1, E2>(
  projects: { list(): Effect.Effect<Project[], E1> },
  agents: { list(): Effect.Effect<Agent[], E2> },
): Effect.Effect<ChatTarget[], E1 | E2> =>
  Effect.gen(function*() {
    const as = yield* agents.list()
    const ps = yield* projects.list()
    return [
      ...as.map((a): ChatTarget => a.builtin
        ? { id: 'general', label: a.name, kind: 'general', cwd: a.cwd }
        : { id: `agent:${a.id}`, label: a.name, kind: 'agent', cwd: a.cwd }),
      ...ps.flatMap((p): ChatTarget[] => [
        { id: `project:${p.id}`, label: `${p.name} (folder)`, kind: 'project', cwd: p.cwd },
        ...p.repos.map((r): ChatTarget => ({ id: `repo:${p.id}:${r.name}`, label: `${p.name}/${r.name}`, kind: 'repo', cwd: r.path })),
      ]),
    ]
  })

/** A target string matches by id, label (case-insensitive) or exact cwd. */
export const resolveTarget = (targets: ChatTarget[], s: string): ChatTarget | undefined => {
  const q = s.trim()
  const lower = q.toLowerCase()
  return targets.find((t) => t.id === q) ?? targets.find((t) => t.label.toLowerCase() === lower)
    ?? targets.find((t) => q.startsWith('/') && resolve(t.cwd) === resolve(q))
}
