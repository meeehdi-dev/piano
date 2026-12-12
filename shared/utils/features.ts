// Feature inventory for the /usage page: server routes (counted by middleware), UI-only features (counted via beacon), piano's own pi tools.
// Keep in sync with server/api/**: tests/features.test.ts fails when a route is in neither list.

export const ROUTE_FEATURES = [
  { id: 'agent.create', method: 'POST', route: '/api/agents', label: 'Create agent' },
  { id: 'agent.reorder', method: 'PUT', route: '/api/agents/order', label: 'Reorder agents' },
  { id: 'agent.delete', method: 'DELETE', route: '/api/agents/:id', label: 'Delete agent' },
  { id: 'agent.update', method: 'PUT', route: '/api/agents/:id', label: 'Update agent' },
  { id: 'chat.create', method: 'POST', route: '/api/chats', label: 'Create chat' },
  { id: 'chat.delete', method: 'DELETE', route: '/api/chats/:id', label: 'Delete chat' },
  { id: 'chat.abort', method: 'POST', route: '/api/chats/:id/abort', label: 'Stop chat' },
  { id: 'chat.reorder', method: 'PUT', route: '/api/chats/order', label: 'Reorder chats' },
  { id: 'chat.close', method: 'DELETE', route: '/api/chats/:id/active', label: 'Close chat' },
  { id: 'chat.dequeue', method: 'POST', route: '/api/chats/:id/dequeue', label: 'Restore queued message' },
  { id: 'chat.send', method: 'POST', route: '/api/chats/:id/messages', label: 'Send message' },
  { id: 'chat.move', method: 'POST', route: '/api/chats/:id/move', label: 'Move chat' },
  { id: 'chat.title-suggestion', method: 'POST', route: '/api/chats/:id/title-suggestion', label: 'Suggest title' },
  { id: 'chat.dialog-answer', method: 'POST', route: '/api/chats/:id/ui', label: 'Answer dialog' },
  { id: 'chat.worktree-open', method: 'POST', route: '/api/chats/:id/worktree', label: 'Move chat to worktree' },
  { id: 'chat.worktree-close', method: 'DELETE', route: '/api/chats/:id/worktree', label: 'Move chat back to repo' },
  { id: 'file.view', method: 'GET', route: '/api/files', label: 'View file' },
  { id: 'fs.list', method: 'GET', route: '/api/fs/list', label: 'Browse folders' },
  { id: 'fs.mkdir', method: 'POST', route: '/api/fs/mkdir', label: 'Create folder' },
  { id: 'git.files', method: 'GET', route: '/api/git-status/files', label: 'List changed files' },
  { id: 'git.diff', method: 'GET', route: '/api/git-status/diff', label: 'View file diff' },
  { id: 'project.create', method: 'POST', route: '/api/projects', label: 'Create project' },
  { id: 'project.edit', method: 'PATCH', route: '/api/projects/:id', label: 'Edit project' },
  { id: 'project.reorder', method: 'PUT', route: '/api/projects/order', label: 'Reorder projects' },
  { id: 'project.delete', method: 'DELETE', route: '/api/projects/:id', label: 'Delete project' },
  { id: 'settings.update', method: 'PUT', route: '/api/settings', label: 'Update settings' },
  { id: 'instructions.update', method: 'PUT', route: '/api/instructions', label: 'Update instructions' },
  { id: 'skill.create', method: 'POST', route: '/api/skills', label: 'Create skill' },
  { id: 'skill.update', method: 'PUT', route: '/api/skills/:name', label: 'Update skill' },
  { id: 'skill.delete', method: 'DELETE', route: '/api/skills/:name', label: 'Delete skill' },
  { id: 'prompt.create', method: 'POST', route: '/api/prompts', label: 'Create prompt' },
  { id: 'prompt.update', method: 'PUT', route: '/api/prompts/:name', label: 'Update prompt' },
  { id: 'prompt.delete', method: 'DELETE', route: '/api/prompts/:name', label: 'Delete prompt' },
  { id: 'trust.set', method: 'POST', route: '/api/trust', label: 'Set trust' },
  { id: 'upload.create', method: 'POST', route: '/api/uploads', label: 'Upload file' },
] as const satisfies readonly { id: string; method: string; route: string; label: string }[]

/** Routes never counted: polls, streams, automatic loads, and PATCH /api/chats/:id (split into UI features). */
export const NOISE_ROUTES = [
  { method: 'POST', route: '/api/usage' },
  { method: 'GET', route: '/api/usage' },
  { method: 'GET', route: '/api/agents' },
  { method: 'GET', route: '/api/chats' },
  { method: 'GET', route: '/api/chats/:id' },
  { method: 'PATCH', route: '/api/chats/:id' },
  { method: 'GET', route: '/api/chats/:id/entries' },
  { method: 'GET', route: '/api/chats/:id/stream' },
  { method: 'POST', route: '/api/chats/:id/seen' },
  { method: 'POST', route: '/api/files/check' },
  { method: 'GET', route: '/api/files/raw' }, // Range requests: one view = many hits; see file-viewer.media
  { method: 'POST', route: '/api/git-status/fetch' },
  { method: 'GET', route: '/api/git-status' },
  { method: 'GET', route: '/api/worktrees' },
  { method: 'GET', route: '/api/health' },
  { method: 'GET', route: '/api/icons' },
  { method: 'GET', route: '/api/models' },
  { method: 'GET', route: '/api/projects' },
  { method: 'GET', route: '/api/settings' },
  { method: 'GET', route: '/api/instructions' },
  { method: 'GET', route: '/api/skills' },
  { method: 'GET', route: '/api/skills/:name' },
  { method: 'GET', route: '/api/prompts' },
  { method: 'GET', route: '/api/prompts/:name' },
  { method: 'GET', route: '/api/status' },
  { method: 'GET', route: '/api/trust' },
  { method: 'GET', route: '/api/uploads' }, // existence checks and image loads
] as const satisfies readonly { method: string; route: string }[]

export const UI_FEATURES = [
  { id: 'chat.model-change', label: 'Change model' },
  { id: 'chat.rename', label: 'Rename chat' },
  { id: 'chat.icon-change', label: 'Change chat icon' },
  { id: 'tool-modal.open-chat', label: 'Open tool call from chat' },
  { id: 'tool-modal.nav-button', label: 'Tool call prev/next (button)' },
  { id: 'tool-modal.nav-key', label: 'Tool call prev/next (←/→)' },
  { id: 'file-viewer.raw', label: 'File viewer Raw toggle' },
  { id: 'file-viewer.media', label: 'File viewer shows media' },
  { id: 'chat.mention-click', label: 'Click chat mention' },
  { id: 'dialog.send-chat-accept', label: 'Accept send_chat after hop cap' },
  { id: 'message.copy', label: 'Copy message' },
  { id: 'chat.jump-latest', label: 'Jump to latest' },
  { id: 'chat.jump-previous', label: 'Jump to previous prompt' },
  { id: 'key.stop', label: 'Esc to stop' },
  { id: 'key.close-chat', label: 'Ctrl+D close chat' },
  { id: 'key.restore-all', label: '⌥↑ restore all queued' },
  { id: 'message.undo', label: 'Undo queued message' },
  { id: 'composer.history', label: 'Prompt history (ArrowUp)' },
  { id: 'tree.collapse', label: 'Collapse tree branch' },
  { id: 'sidebar.collapse', label: 'Collapse sidebar' },
  { id: 'sound.mute', label: 'Toggle mute' },
  { id: 'chat.copy-id', label: 'Copy chat id' },
] as const satisfies readonly { id: string; label: string }[]

export const PIANO_TOOLS = ['new_chat', 'send_chat', 'questionnaire'] as const

export type RouteFeatureId = (typeof ROUTE_FEATURES)[number]['id']
export type UiFeatureId = (typeof UI_FEATURES)[number]['id']

/** Start of the last `n` local days, today included. */
export const windowStart = (now: Date, n: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1))

const split = (s: string) => s.split('/')
const uiIds = new Set<string>(UI_FEATURES.map((f) => f.id))

/** The counted feature for a request, or null (noise, unknown, non-/api). */
export function matchRoute(method: string, path: string): RouteFeatureId | null {
  const p = split(path.split(/[?#]/)[0]!)
  if (p[1] !== 'api') return null
  const m = method.toUpperCase()
  for (const f of ROUTE_FEATURES) {
    const r = split(f.route)
    if (f.method === m && r.length === p.length && r.every((s, i) => (s.startsWith(':') ? !!p[i] : s === p[i])))
      return f.id
  }
  return null
}

export const isUiFeature = (id: unknown): id is UiFeatureId => typeof id === 'string' && uiIds.has(id)
