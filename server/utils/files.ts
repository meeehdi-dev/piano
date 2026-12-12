import { Effect } from 'effect'
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { BadRequest, NotFound } from '../services/Errors'
import { resolveUnderRoot } from './dirs'

const MAX_BYTES = 1024 * 1024
const MAX_PATHS = 200
const MAX_PATH_LEN = 4096

export interface FileText {
  path: string
  size: number
  text?: string
  binary?: boolean
  truncated?: boolean
}
interface Opts {
  roots?: string[]
  home?: string
}

const notFound = () => new NotFound({ message: 'File not found' })

/** Real path of a regular file inside one of `roots` (default: home and /tmp). Every failure is the same NotFound. */
export const resolveFile = (path: unknown, cwd?: unknown, opts: Opts = {}): Effect.Effect<string, NotFound> =>
  Effect.try({
    try: () => {
      const home = opts.home ?? homedir()
      if (typeof path !== 'string' || !path || path.includes('\0')) throw 0
      let p = path
      if (p === '~' || p.startsWith('~/')) p = join(home, p.slice(1))
      else if (!isAbsolute(p)) {
        if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw 0
        p = resolve(cwd, p)
      }
      const real = (opts.roots ?? [home, '/tmp']).reduce<string | undefined>((hit, r) => {
        if (hit) return hit
        try {
          return resolveUnderRoot(p, r)
        } catch {
          return undefined
        }
      }, undefined)
      if (!real) throw 0
      if (!statSync(real).isFile()) throw 0
      return real
    },
    catch: notFound,
  })

/** Reads up to 1 MiB of a file; NUL in the first 8 KB means binary (no text). */
export const readText = (real: string, cap = MAX_BYTES): Effect.Effect<FileText, NotFound> =>
  Effect.try({
    try: (): FileText => {
      const { size } = statSync(real)
      const buf = Buffer.alloc(Math.min(size, cap))
      const fd = openSync(real, 'r')
      let n = 0
      try {
        while (n < buf.length) {
          const r = readSync(fd, buf, n, buf.length - n, n)
          if (!r) break
          n += r
        }
      } finally {
        closeSync(fd)
      }
      const data = buf.subarray(0, n)
      if (data.subarray(0, 8192).includes(0)) return { path: real, size, binary: true }
      return {
        path: real,
        size,
        text: new TextDecoder('utf-8', { fatal: false }).decode(data),
        ...(size > cap ? { truncated: true } : {}),
      }
    },
    catch: notFound,
  })

export const crossSite = (site?: string) => !!site && site !== 'same-origin'

/** Existence per path, same order; a bad path is just `false`. */
export const checkFiles = (paths: string[], cwd?: unknown, opts: Opts = {}): Effect.Effect<boolean[], BadRequest> =>
  paths.length > MAX_PATHS || paths.some((p) => typeof p !== 'string' || p.length > MAX_PATH_LEN)
    ? Effect.fail(new BadRequest({ message: 'Too many or too long paths' }))
    : Effect.forEach(paths, (p) =>
        resolveFile(p, cwd, opts).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      )

/** Single `bytes=` range → inclusive offsets; null = whole file, 'bad' = 416. Multi-range is served whole. */
export const parseRange = (h: string | undefined, size: number): { start: number; end: number } | null | 'bad' => {
  const m = h && /^bytes=(\d*)-(\d*)$/.exec(h.trim())
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start > end || start >= size ? 'bad' : { start, end }
}
