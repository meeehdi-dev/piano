import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkFiles, crossSite, parseRange, readText, resolveFile } from '../server/utils/files'
import { mediaOf } from '../shared/utils/media'

let root: string
let outside: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'files-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'files-out-')))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const res = (p: unknown, cwd?: unknown) => Effect.runPromise(resolveFile(p, cwd, { roots: [root], home: root }))
const fail = async (p: unknown, cwd?: unknown) =>
  (await Effect.runPromise(Effect.flip(resolveFile(p, cwd, { roots: [root], home: root })))) as any

describe('resolveFile', () => {
  it('relative resolves against cwd; without absolute cwd fails', async () => {
    mkdirSync(join(root, 'd'))
    writeFileSync(join(root, 'd', 'a.txt'), 'x')
    expect(await res('a.txt', join(root, 'd'))).toBe(join(root, 'd', 'a.txt'))
    expect((await fail('a.txt'))._tag).toBe('NotFound')
    expect((await fail('a.txt', 'd')).message).toBe('File not found')
  })
  it('expands ~/', async () => {
    writeFileSync(join(root, 'h.txt'), 'x')
    expect(await res('~/h.txt')).toBe(join(root, 'h.txt'))
  })
  it('rejects escapes', async () => {
    writeFileSync(join(outside, 'o.txt'), 'x')
    mkdirSync(join(root, 'd'))
    expect((await fail('../x', join(root, 'd')))._tag).toBe('NotFound')
    expect((await fail(join(root, '..', 'nope')))._tag).toBe('NotFound')
    expect((await fail(join(outside, 'o.txt')))._tag).toBe('NotFound')
  })
  it('symlinks: outside rejected, inside ok', async () => {
    writeFileSync(join(outside, 'o.txt'), 'x')
    writeFileSync(join(root, 'in.txt'), 'x')
    symlinkSync(join(outside, 'o.txt'), join(root, 'bad'))
    symlinkSync(join(root, 'in.txt'), join(root, 'good'))
    expect((await fail(join(root, 'bad')))._tag).toBe('NotFound')
    expect(await res(join(root, 'good'))).toBe(join(root, 'in.txt'))
  })
  it('accepts any of several roots', async () => {
    writeFileSync(join(outside, 'o.txt'), 'x')
    expect(
      await Effect.runPromise(resolveFile(join(outside, 'o.txt'), undefined, { roots: [root, outside], home: root })),
    ).toBe(join(outside, 'o.txt'))
  })
  it('directory is not a file', async () => {
    mkdirSync(join(root, 'd'))
    expect((await fail(join(root, 'd')))._tag).toBe('NotFound')
  })
})

describe('readText', () => {
  const rd = (p: string, cap?: number) => Effect.runPromise(readText(p, cap))
  it('reads text', async () => {
    writeFileSync(join(root, 'a'), 'héllo')
    expect(await rd(join(root, 'a'))).toEqual({ path: join(root, 'a'), size: 6, text: 'héllo' })
  })
  it('flags binary', async () => {
    writeFileSync(join(root, 'b'), Buffer.from([65, 0, 66]))
    const r = await rd(join(root, 'b'))
    expect(r.binary).toBe(true)
    expect(r.text).toBeUndefined()
  })
  it('truncates at cap (1 MiB default)', async () => {
    writeFileSync(join(root, 'big'), 'a'.repeat(1024 * 1024 + 10))
    const r = await rd(join(root, 'big'))
    expect(r.truncated).toBe(true)
    expect(r.text!.length).toBe(1024 * 1024)
    expect(r.size).toBe(1024 * 1024 + 10)
    expect((await rd(join(root, 'big'), 20)).text).toBe('a'.repeat(20))
  })
})

describe('checkFiles', () => {
  const ck = (p: string[], cwd?: string) => Effect.runPromise(checkFiles(p, cwd, { roots: [root], home: root }))
  it('keeps order, never fails per path', async () => {
    writeFileSync(join(root, 'a'), 'x')
    expect(await ck(['nope', 'a', '../zz', join(outside, 'q')], root)).toEqual([false, true, false, false])
  })
  it('rejects >200 paths or long path', async () => {
    const e = (p: string[]) => Effect.runPromise(Effect.flip(checkFiles(p, root, { roots: [root] }))) as Promise<any>
    expect((await e(Array(201).fill('a')))._tag).toBe('BadRequest')
    expect((await e(['a'.repeat(4097)]))._tag).toBe('BadRequest')
    expect(await ck(Array(200).fill('a'))).toHaveLength(200)
  })
})

describe('crossSite', () => {
  it.each([
    [undefined, false],
    ['same-origin', false],
    ['same-site', true],
    ['cross-site', true],
    ['none', true],
  ])('%s -> %s', (v, o) => {
    expect(crossSite(v)).toBe(o)
  })
})

describe('parseRange', () => {
  it('parses single ranges, clamps, rejects unsatisfiable', () => {
    expect(parseRange(undefined, 10)).toBeNull()
    expect(parseRange('bytes=0-1,4-5', 10)).toBeNull()
    expect(parseRange('bytes=2-4', 10)).toEqual({ start: 2, end: 4 })
    expect(parseRange('bytes=2-', 10)).toEqual({ start: 2, end: 9 })
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
    expect(parseRange('bytes=5-99', 10)).toEqual({ start: 5, end: 9 })
    expect(parseRange('bytes=10-', 10)).toBe('bad')
    expect(parseRange('bytes=0-', 0)).toBe('bad')
  })
})

describe('mediaOf', () => {
  it('knows safe asset types only', () => {
    expect(mediaOf('/a/b.PDF')).toEqual({ type: 'application/pdf', kind: 'pdf' })
    expect(mediaOf('x.mp4')?.kind).toBe('video')
    expect(mediaOf('/a/b.svg')).toBeNull()
    expect(mediaOf('/a/b.html')).toBeNull()
    expect(mediaOf('/a/png')).toBeNull()
  })
})
