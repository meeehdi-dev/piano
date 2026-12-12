import { Effect } from 'effect'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseAttachmentPath } from '../shared/utils/attachments'
import { fileHeaders, resolveUpload, saveUpload } from '../server/utils/uploads'

let root: string
let outside: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'up-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'up-out-')))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const save = (name: unknown, body: Readable) => Effect.runPromise(saveUpload(name, body, root))
const fail = (name: unknown, body: Readable) =>
  Effect.runPromise(Effect.flip(saveUpload(name, body, root))) as Promise<any>
const uuid = '123e4567-e89b-12d3-a456-426614174000'
const uuid2 = '123e4567-e89b-12d3-a456-426614174001'

describe('saveUpload', () => {
  it('streams bytes to a 0600 file in a 0700 folder', async () => {
    const data = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251))
    const r = await save('my shot.png', Readable.from([data.subarray(0, 100_000), data.subarray(100_000)]))
    expect(r.name).toBe('my-shot.png')
    expect(r.path.startsWith(join(root, 'piano-'))).toBe(true)
    expect(parseAttachmentPath(r.path)).toEqual({ path: r.path, name: 'my-shot.png', image: true })
    expect(readFileSync(r.path).equals(data)).toBe(true)
    expect(statSync(r.path).mode & 0o777).toBe(0o600)
    expect(statSync(join(r.path, '..')).mode & 0o777).toBe(0o700)
  })
  it('sanitizes the name', async () => {
    const r = await save('../../etc/pa ss?wd', Readable.from([Buffer.from('x')]))
    expect(r.path.startsWith(root + '/piano-')).toBe(true)
    expect(r.name).toBe('pa-ss_wd')
    expect((await save(undefined, Readable.from([Buffer.from('x')]))).name).toBe('file')
  })
  it('empty body → BadRequest, no folder left', async () => {
    expect((await fail('a.txt', Readable.from([]))).message).toBe('Empty upload')
    expect(readdirSync(root)).toEqual([])
  })
  it('failing stream → BadRequest, no folder left', async () => {
    const s = new PassThrough()
    const p = fail('a.txt', s)
    s.write('abc')
    s.destroy(new Error('aborted'))
    expect((await p)._tag).toBe('BadRequest')
    expect(readdirSync(root)).toEqual([])
  })
})

describe('resolveUpload', () => {
  const ok = (p: unknown) => Effect.runPromise(resolveUpload(p, [root]))
  const nf = async (p: unknown) =>
    expect(((await Effect.runPromise(Effect.flip(resolveUpload(p, [root])))) as any)._tag).toBe('NotFound')
  const mk = (rel: string, body = 'x') => {
    const f = join(root, rel)
    mkdirSync(join(f, '..'), { recursive: true })
    writeFileSync(f, body)
    return f
  }

  it('serves piano and pi-clipboard files', async () => {
    const a = mk(`piano-${uuid}/shot.png`)
    const b = mk(`pi-clipboard-${uuid}.png`)
    expect(await ok(a)).toBe(a)
    expect(await ok(b)).toBe(b)
  })
  it('rejects escapes, symlinks out, bad pattern, dirs, missing, non-strings', async () => {
    mk(`piano-${uuid}/a.txt`)
    await nf(`${root}/piano-${uuid}/../../${outside.split('/').pop()}/x`)
    writeFileSync(join(outside, 'secret.txt'), 's')
    mkdirSync(join(root, `piano-${uuid2}`))
    symlinkSync(join(outside, 'secret.txt'), join(root, `piano-${uuid2}`, 'link.txt'))
    await nf(join(root, `piano-${uuid2}`, 'link.txt'))
    const o = join(outside, `piano-${uuid}`)
    mkdirSync(o)
    writeFileSync(join(o, 'f.txt'), 'x')
    await nf(join(o, 'f.txt'))
    await nf(mk('notes/readme.txt'))
    await nf(join(root, `piano-${uuid}`))
    await nf(join(root, `piano-${uuid}`, 'missing.txt'))
    await nf(undefined)
    await nf('relative/piano-x/a.png')
  })
})

describe('fileHeaders', () => {
  it('images keep their type; everything else downloads', () => {
    expect(fileHeaders('/t/piano-x/a.PNG')['Content-Type']).toBe('image/png')
    expect(fileHeaders('/t/piano-x/a.png')['Content-Disposition']).toBeUndefined()
    for (const f of ['a.svg', 'a.pdf']) {
      const h = fileHeaders(`/t/piano-x/${f}`)
      expect(h['Content-Type']).toBe('application/octet-stream')
      expect(h['Content-Disposition']).toContain('attachment')
      expect(h['X-Content-Type-Options']).toBe('nosniff')
    }
  })
})
