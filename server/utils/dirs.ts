import { Effect } from 'effect'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { DirEntry, DirListing } from '../../shared/types/project'
import { BadRequest } from '../services/Errors'

const msg = (e: unknown) => {
  const c = (e as { code?: string }).code
  return c === 'ENOENT'
    ? 'Folder not found'
    : c === 'ENOTDIR'
      ? 'Not a folder'
      : c === 'EACCES' || c === 'EPERM'
        ? 'Permission denied'
        : 'Cannot read folder'
}

/** Real path of absolute `p`, which must lie inside `root`. Throws BadRequest outside; fs errors from realpath pass through. */
export const resolveUnderRoot = (p: string, root: string): string => {
  const rootRaw = resolve(root)
  const rootReal = realpathSync(rootRaw)
  const under = (x: string) => [rootReal, rootRaw].some((r) => x === r || x.startsWith(r + '/'))
  const outside = new BadRequest({ message: 'Outside your home folder' })
  // Check before realpath so paths outside root don't leak whether they exist.
  if (!under(resolve(p))) throw outside
  const real = realpathSync(p)
  if (!under(real)) throw outside
  return real
}

/** Subfolders of an absolute path inside `root` (default: home). Never lists files or contents. */
export const listDirs = (
  pathIn?: unknown,
  opts: { hidden?: boolean; root?: string; limit?: number } = {},
): Effect.Effect<DirListing, BadRequest> =>
  Effect.try({
    try: (): DirListing => {
      const rootRaw = resolve(opts.root ?? homedir())
      const rootReal = realpathSync(rootRaw)
      const p = pathIn ?? rootReal
      if (typeof p !== 'string' || !isAbsolute(p)) throw new BadRequest({ message: 'Path must be absolute' })
      const real = resolveUnderRoot(p, rootRaw)
      if (!statSync(real).isDirectory()) throw new BadRequest({ message: 'Not a folder' })
      const limit = opts.limit ?? 1000
      const under = (x: string) => [rootReal, rootRaw].some((r) => x === r || x.startsWith(r + '/'))
      // Symlinks only count when they resolve to a folder inside the root.
      const linkOk = (path: string) => {
        try {
          const r = realpathSync(path)
          return under(r) && statSync(r).isDirectory()
        } catch {
          return false
        }
      }
      const all = readdirSync(real, { withFileTypes: true })
        .filter((d) => d.name !== '.git' && (opts.hidden || !d.name.startsWith('.')))
        .filter((d) => d.isDirectory() || (d.isSymbolicLink() && linkOk(join(real, d.name))))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      const entries: DirEntry[] = all
        .slice(0, limit)
        .map((name) => ({ name, path: join(real, name), isRepo: existsSync(join(real, name, '.git')) }))
      return {
        path: real,
        parent: real === rootReal ? null : dirname(real),
        isRepo: existsSync(join(real, '.git')),
        entries,
        truncated: all.length > limit,
      }
    },
    catch: (e) => (e instanceof BadRequest ? e : new BadRequest({ message: msg(e) })),
  })

/** Creates folder `name` inside `parent` (absolute, real path under `root`, default home). Returns the new real path. */
export const makeDir = (
  parent: unknown,
  name: unknown,
  opts: { root?: string } = {},
): Effect.Effect<{ path: string }, BadRequest> =>
  Effect.try({
    try: () => {
      if (typeof parent !== 'string' || !isAbsolute(parent))
        throw new BadRequest({ message: 'Parent must be an absolute path' })
      if (typeof name !== 'string') throw new BadRequest({ message: 'Name is required' })
      const n = name.trim()
      if (!n || n === '.' || n === '..' || /[/\0]/.test(n)) throw new BadRequest({ message: 'Invalid folder name' })
      if (Buffer.byteLength(n) > 255) throw new BadRequest({ message: 'Folder name is too long' })
      const real = resolveUnderRoot(parent, opts.root ?? homedir())
      if (!statSync(real).isDirectory()) throw new BadRequest({ message: 'Not a folder' })
      const path = join(real, n)
      try {
        mkdirSync(path, { mode: 0o755 })
      } catch (e) {
        if ((e as { code?: string }).code === 'EEXIST')
          throw new BadRequest({ message: 'A file or folder with that name already exists' })
        throw e
      }
      return { path }
    },
    catch: (e) => (e instanceof BadRequest ? e : new BadRequest({ message: msg(e) })),
  })
