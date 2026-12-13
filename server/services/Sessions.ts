import { Context, Effect, Layer } from 'effect'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { NotFound } from './Errors'
import {
  defaultSessionsRoot,
  diffViews,
  listFiles,
  refreshIndex,
  sessionDirName,
  viewOf,
  withOrphanAgents,
  type SessionInfo,
  type SessionIndex,
  type SessionView,
} from '../utils/sessionFile'

const MAX_CACHED = 20

export interface SessionsShape {
  /** Session dir of a cwd (lossy name; `list` checks header cwd). */
  readonly dirFor: (cwd: string) => string
  /** Sessions whose header cwd == `cwd`, newest activity first. Unreadable files are skipped. */
  readonly list: (cwd: string) => Effect.Effect<SessionInfo[]>
  /** File of session `id` in `cwd`'s dir (`<ts>_<id>.jsonl`). */
  readonly find: (cwd: string, id: string) => Effect.Effect<string, NotFound>
  /** Fresh view of a file, via the (size, mtime) cache. `NotFound` when the file is gone. */
  readonly read: (file: string) => Effect.Effect<SessionView & { index: SessionIndex }, NotFound>
  /**
   * Follow a file: pass the previously returned `view` (or none). `reset` = replace client state;
   * `changed` = messages to send (all of them on reset).
   */
  readonly follow: (
    file: string,
    prev?: SessionView,
  ) => Effect.Effect<{ view: SessionView; changed: SessionView['messages']; reset: boolean }, NotFound>
}

export class Sessions extends Context.Service<Sessions, SessionsShape>()('piano/services/Sessions') {
  /** `root` = `~/.pi/agent/sessions` by default; tests pass a temp dir. */
  static readonly layerWith = (root: string) =>
    Layer.sync(Sessions, () => {
      // Insertion-ordered Map as a tiny LRU.
      const cache = new Map<string, SessionIndex>()
      const remember = (file: string, index: SessionIndex) => {
        cache.delete(file)
        cache.set(file, index)
        if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
      }
      const load = (file: string) =>
        Effect.tryPromise({
          try: () => refreshIndex(file, cache.get(file)),
          catch: () => new NotFound({ message: 'Session not found' }),
        }).pipe(Effect.tap((r) => Effect.sync(() => remember(file, r.index))))
      /** Unbounded: one small info per session file, reparsed only when (size, mtime) changed. */
      const infos = new Map<string, { size: number; mtimeMs: number; info: Omit<SessionInfo, 'file'> | null }>()
      const infoOf = async (file: string) => {
        const st = await stat(file)
        const hit = infos.get(file)
        if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.info
        const r = await refreshIndex(file, cache.get(file)) // incremental when the LRU holds it, same as `load`
        remember(file, r.index)
        const info = viewOf(r.index).info
        infos.set(file, { size: r.index.size, mtimeMs: r.index.mtimeMs, info })
        return info
      }
      // Own small LRU for orphaned subagent children, so they never evict the followed chat from `cache`.
      const kids = new Map<string, SessionIndex>()
      const loadChild = async (f: string) => {
        const r = await refreshIndex(f, kids.get(f))
        kids.delete(f)
        kids.set(f, r.index)
        if (kids.size > MAX_CACHED) kids.delete(kids.keys().next().value!)
        return r.index
      }
      const dirFor = (cwd: string) => join(root, sessionDirName(cwd))

      const list: SessionsShape['list'] = (cwd) =>
        Effect.promise(() => listFiles(dirFor(cwd))).pipe(
          Effect.catch(() => Effect.succeed([] as string[])),
          Effect.flatMap((files) =>
            Effect.forEach(
              files,
              (file) =>
                Effect.tryPromise(() => infoOf(file)).pipe(
                  Effect.map((info): SessionInfo[] => (info && info.cwd === cwd ? [{ ...info, file }] : [])),
                  Effect.catch(() => Effect.succeed([] as SessionInfo[])),
                ),
              { concurrency: 8 },
            ),
          ),
          Effect.map((all) => all.flat().sort((a, b) => b.updatedAt - a.updatedAt)),
        )

      return {
        dirFor,
        list,
        find: (cwd, id) =>
          Effect.promise(() => listFiles(dirFor(cwd))).pipe(
            Effect.catch(() => Effect.succeed([] as string[])),
            Effect.flatMap((files) => {
              const f = files.find((p) => p.endsWith(`_${id}.jsonl`))
              return f ? Effect.succeed(f) : Effect.fail(new NotFound({ message: 'Chat not found' }))
            }),
          ),
        read: (file) =>
          load(file).pipe(
            Effect.flatMap((r) =>
              Effect.promise(() => withOrphanAgents(file, viewOf(r.index), loadChild)).pipe(
                Effect.map((v) => ({ ...v, index: r.index })),
              ),
            ),
          ),
        follow: (file, prev) =>
          load(file).pipe(
            Effect.flatMap((r) =>
              Effect.promise(() => withOrphanAgents(file, viewOf(r.index), loadChild)).pipe(
                Effect.map((view) => {
                  const d = diffViews(prev, view, r.shrunk)
                  return { view, changed: d.changed, reset: d.reset }
                }),
              ),
            ),
          ),
      }
    })

  static readonly layer = Layer.suspend(() => Sessions.layerWith(defaultSessionsRoot()))
}
