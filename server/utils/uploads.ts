import { Effect } from 'effect'
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, realpath, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, sep } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BadRequest, NotFound } from '../services/Errors'
import { parseAttachmentPath, safeName } from '../../shared/utils/attachments'

/** Streams `body` to `<root>/piano-<uuid>/<safe name>` (mode 0600, no size cap). The path stays under `root` as given (not realpath'd), like pi. */
export const saveUpload = (
  name: unknown,
  body: Readable,
  root: string = tmpdir(),
): Effect.Effect<{ path: string; name: string }, BadRequest> =>
  Effect.tryPromise({
    try: async () => {
      body.on('error', () => {}) // errors before pipeline attaches (during mkdir) must not be unhandled
      const safe = safeName(typeof name === 'string' ? name : '')
      const dir = join(root, `piano-${randomUUID()}`)
      await mkdir(dir, { mode: 0o700 })
      const path = join(dir, safe)
      try {
        const out = createWriteStream(path, { flags: 'wx', mode: 0o600 })
        await pipeline(body, out)
        if (out.bytesWritten === 0) throw new BadRequest({ message: 'Empty upload' })
      } catch (e) {
        await rm(dir, { recursive: true, force: true })
        throw e instanceof BadRequest ? e : new BadRequest({ message: 'Upload failed' })
      }
      return { path, name: safe }
    },
    catch: (e) => (e instanceof BadRequest ? e : new BadRequest({ message: 'Upload failed' })),
  })

let roots: Promise<string[]> | undefined
/** Real temp roots: `tmpdir()` plus macOS's per-user temp dir (where terminal pi writes when TMPDIR differs). */
export const uploadRoots = (): Promise<string[]> =>
  (roots ??= (async () => {
    const found = [await realpath(tmpdir())]
    if (process.platform === 'darwin') {
      const dir = await new Promise<string>((res) =>
        execFile('getconf', ['DARWIN_USER_TEMP_DIR'], (err, out) => res(err ? '' : out.trim())),
      )
      try {
        if (dir) found.push(await realpath(dir))
      } catch {
        /* ignore */
      }
    }
    return [...new Set(found)]
  })())

/** Real path of a servable upload, or NotFound (bad pattern, outside the roots, not a regular file). */
export const resolveUpload = (path: unknown, rootList: string[]): Effect.Effect<string, NotFound> =>
  Effect.tryPromise({
    try: async () => {
      if (typeof path !== 'string' || !isAbsolute(path) || !parseAttachmentPath(path)) throw 0
      const real = await realpath(path)
      if (!rootList.some((r) => real.startsWith(r + sep))) throw 0
      // A symlink must not escape: the target must also look like an upload.
      if (!parseAttachmentPath(real) || !(await stat(real)).isFile()) throw 0
      return real
    },
    catch: () => new NotFound({ message: 'File not found' }),
  })

const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export const fileHeaders = (file: string): Record<string, string> => {
  const type = IMAGES[extname(file).toLowerCase()]
  return {
    'Cache-Control': 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': type ?? 'application/octet-stream',
    ...(type ? {} : { 'Content-Disposition': `attachment; filename="${basename(file).replace(/[^\w.-]/g, '_')}"` }),
  }
}

export const openUpload = (file: string) => createReadStream(file)
