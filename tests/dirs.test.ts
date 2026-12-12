import { Effect } from 'effect'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listDirs, makeDir } from '../server/utils/dirs'

let root: string
let outside: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'dirs-root-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'dirs-out-')))
})
afterEach(() => {
  try {
    chmodSync(join(root, 'locked'), 0o755)
  } catch {}
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const ls = (p?: unknown, o: { hidden?: boolean; limit?: number } = {}) => Effect.runPromise(listDirs(p, { root, ...o }))
const bad = async (p?: unknown) => (await Effect.runPromise(Effect.flip(listDirs(p, { root })))) as any
const names = (r: { entries: { name: string }[] }) => r.entries.map((e) => e.name)

describe('listDirs', () => {
  it('defaults to root; no parent; files excluded', async () => {
    mkdirSync(join(root, 'a'))
    writeFileSync(join(root, 'f.txt'), '')
    const r = await ls()
    expect(r.path).toBe(root)
    expect(r.parent).toBeNull()
    expect(names(r)).toEqual(['a'])
    expect((await ls(join(root, 'a'))).parent).toBe(root)
  })

  it('dot-folders need hidden; .git never listed; parent isRepo', async () => {
    mkdirSync(join(root, '.cfg'))
    mkdirSync(join(root, '.git'))
    mkdirSync(join(root, 'x'))
    expect(names(await ls())).toEqual(['x'])
    const h = await ls(undefined, { hidden: true })
    expect(names(h)).toEqual(['.cfg', 'x'])
    expect(h.isRepo).toBe(true)
  })

  it('repo detection incl. .git file; sorted case-insensitively', async () => {
    mkdirSync(join(root, 'b'))
    mkdirSync(join(root, 'B2'))
    mkdirSync(join(root, 'a'))
    mkdirSync(join(root, 'r1', '.git'), { recursive: true })
    mkdirSync(join(root, 'r2'))
    writeFileSync(join(root, 'r2', '.git'), 'gitdir: x')
    const r = await ls()
    expect(names(r)).toEqual(['a', 'b', 'B2', 'r1', 'r2'])
    expect(r.entries.filter((e) => e.isRepo).map((e) => e.name)).toEqual(['r1', 'r2'])
  })

  it('rejects bad paths', async () => {
    writeFileSync(join(root, 'file'), '')
    for (const p of ['rel', 5, '/', join(root, '..', 'x'), join(root, 'missing'), join(root, 'file')]) {
      expect((await bad(p))._tag).toBe('BadRequest')
    }
    expect((await bad('/')).message).toBe('Outside your home folder')
    expect((await bad(join(root, 'missing'))).message).toBe('Folder not found')
    expect((await bad(join(root, 'file'))).message).toBe('Not a folder')
  })

  it('symlinks: escape rejected and unlisted, inside listed, broken skipped', async () => {
    mkdirSync(join(root, 'real'))
    symlinkSync(join(root, 'real'), join(root, 'ok'))
    symlinkSync(outside, join(root, 'esc'))
    symlinkSync(join(root, 'nope'), join(root, 'broken'))
    expect((await bad(join(root, 'esc'))).message).toBe('Outside your home folder')
    expect(names(await ls())).toEqual(['ok', 'real'])
  })

  it('truncates', async () => {
    for (const n of ['a', 'b', 'c']) mkdirSync(join(root, n))
    const r = await ls(undefined, { limit: 2 })
    expect(names(r)).toEqual(['a', 'b'])
    expect(r.truncated).toBe(true)
    expect((await ls()).truncated).toBe(false)
  })

  it('lists inside a dot-folder without the flag', async () => {
    mkdirSync(join(root, '.cfg', 'sub'), { recursive: true })
    expect(names(await ls(join(root, '.cfg')))).toEqual(['sub'])
  })

  it.skipIf(process.getuid?.() === 0)('permission denied', async () => {
    mkdirSync(join(root, 'locked'))
    chmodSync(join(root, 'locked'), 0)
    expect((await bad(join(root, 'locked'))).message).toBe('Permission denied')
  })
})

describe('makeDir', () => {
  const mk = (parent: unknown, name: unknown) => Effect.runPromise(makeDir(parent, name, { root }))
  const mkBad = async (parent: unknown, name: unknown) =>
    (await Effect.runPromise(Effect.flip(makeDir(parent, name, { root })))) as any

  it('creates a subfolder (0755) and returns its path', async () => {
    expect(await mk(root, ' new ')).toEqual({ path: join(root, 'new') })
    expect(statSync(join(root, 'new')).mode & 0o777).toBe(0o755)
  })

  it('refuses bad names, existing folders, relative parents and parents outside the root', async () => {
    mkdirSync(join(root, 'a'))
    for (const n of ['', '  ', '.', '..', 'x/y', 'a\0b', 'a'.repeat(256), 'a', 5])
      expect((await mkBad(root, n))._tag).toBe('BadRequest')
    expect((await mkBad('rel', 'x'))._tag).toBe('BadRequest')
    expect((await mkBad(outside, 'x'))._tag).toBe('BadRequest')
    expect((await mkBad(join(root, '..'), 'x'))._tag).toBe('BadRequest')
    expect(existsSync(join(outside, 'x'))).toBe(false)
  })

  it('refuses a file as parent', async () => {
    writeFileSync(join(root, 'f'), '')
    expect((await mkBad(join(root, 'f'), 'x'))._tag).toBe('BadRequest')
  })
})
