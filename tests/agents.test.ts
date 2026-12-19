import { Effect } from 'effect'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { isSidebarAgent } from '../shared/types/agent'
import { makeDb, migrate } from '../server/services/Db'
import { makeAgents } from '../server/services/Agents'
import { makePiConfig } from '../server/services/PiConfig'
import { makeProjects } from '../server/services/Projects'
import { fakeGit } from './fake-git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agents-')))
  const home = join(root, 'home')
  const dataDir = join(root, 'data')
  const agentDir = join(root, 'agent')
  mkdirSync(home)
  mkdirSync(dataDir)
  mkdirSync(agentDir)
  const raw = new DatabaseSync(':memory:')
  migrate(raw)
  const db = makeDb(raw)
  const fake = fakeGit()
  const projects = makeProjects(db, fake.exec, { home, dataDir })
  const cfg = makePiConfig({ agentDir, dataDir })
  const a = makeAgents(db, cfg, projects, dataDir, home)
  const dir = (n: string) => {
    const d = join(home, n)
    mkdirSync(d)
    return d
  }
  const mk = (name: string, extra: object = {}) => go(a.create({ name, description: `${name} agent`, ...extra }))
  return { root, home, dataDir, agentDir, raw, db, fake, projects, cfg, a, dir, mk }
}

describe('agents', () => {
  it('lists files by agent_order, then name; broken files carry error and are not sidebar agents', async () => {
    const s = setup()
    await s.mk('b')
    await s.mk('a')
    await s.mk('c', { mode: 'subagent' })
    writeFileSync(join(s.agentDir, 'agents', 'nodesc.md'), '---\nname: nodesc\n---\nbody\n')
    expect((await go(s.a.list())).map((x) => x.id)).toEqual(['a', 'b', 'c', 'nodesc'])
    const l = await go(s.a.list())
    expect(l.find((x) => x.id === 'nodesc')?.error).toBeTruthy()
    expect(l.filter(isSidebarAgent).map((x) => x.id)).toEqual(['a', 'b'])
    await go(s.a.reorder(['c', 'b']))
    expect((await go(s.a.list())).map((x) => x.id)).toEqual(['c', 'b', 'a', 'nodesc'])
    expect((await fail(s.a.reorder([1])))._tag).toBe('BadRequest')
    expect((await fail(s.a.reorder(['a', 'a'])))._tag).toBe('BadRequest')
  })

  it('default folder = DATA_DIR/agents/<id>; byCwd only finds sidebar agents', async () => {
    const s = setup()
    const a = await s.mk('writer')
    expect(a.folder).toBe(join(s.dataDir, 'agents', 'writer'))
    expect((await go(s.a.byCwd(a.folder)))?.id).toBe('writer')
    await s.mk('sub', { mode: 'subagent' })
    expect(await go(s.a.byCwd(join(s.dataDir, 'agents', 'sub')))).toBeUndefined()
  })

  it('rejects bad cwd', async () => {
    const s = setup()
    const file = join(s.home, 'f')
    writeFileSync(file, '')
    const outside = join(s.root, 'outside')
    mkdirSync(outside)
    const repo = s.dir('repo')
    s.fake.repos.add(repo)
    await go(s.projects.create({ path: repo }))
    const plainProj = s.dir('plainproj')
    await go(s.projects.create({ path: plainProj })) // non-git
    const taken = s.dir('taken')
    await s.mk('one', { cwd: taken })
    for (const bad of ['rel/path', join(s.home, 'missing'), file, outside, taken, repo, plainProj]) {
      expect((await fail(s.a.create({ name: 'x', description: 'x', cwd: bad })))._tag).toBe('BadRequest')
    }
    expect((await fail(s.a.create({ name: 'x', description: 'x', icon: 'nope-not-an-icon' })))._tag).toBe('BadRequest')
  })

  it('stores the canonical path (symlink resolved)', async () => {
    const s = setup()
    const real = s.dir('real')
    const link = join(s.home, 'link')
    symlinkSync(real, link)
    expect((await s.mk('x', { cwd: link })).cwd).toBe(real)
  })

  it('update renames the file and its order row; keeps unknown keys; a taken name is 400', async () => {
    const s = setup()
    await s.mk('a')
    await s.mk('b')
    await go(s.a.reorder(['b', 'a']))
    const f = join(s.agentDir, 'agents', 'a.md')
    writeFileSync(
      f,
      readFileSync(f, 'utf8')
        .replace('---\n\n', '---\n')
        .replace(/\n---\n/, '\ncolor: red\n---\n'),
    )
    const r = await go(s.a.update('a', { name: 'z', description: 'zed', icon: 'bot' }))
    expect(r).toMatchObject({ id: 'z', icon: 'bot' })
    expect(existsSync(f)).toBe(false)
    expect(readFileSync(join(s.agentDir, 'agents', 'z.md'), 'utf8')).toContain('color: red')
    expect((await go(s.a.list())).map((x) => x.id)).toEqual(['b', 'z'])
    expect((await fail(s.a.update('z', { name: 'b', description: 'x' })))._tag).toBe('BadRequest')
    expect((await fail(s.a.update('nope', { name: 'x', description: 'x' })))._tag).toBe('NotFound')
  })

  it('renaming an agent without cwd keeps its default folder (chats stay attached)', async () => {
    const s = setup()
    const old = (await s.mk('a')).folder
    mkdirSync(old, { recursive: true })
    const r = await go(s.a.update('a', { name: 'z', description: 'zed' }))
    expect(r.folder).toBe(old)
    expect(r.cwd).toBe(old)
  })

  it('delete removes the file and order row only; the folder stays', async () => {
    const s = setup()
    const d = s.dir('keep')
    writeFileSync(join(d, 'AGENTS.md'), 'x')
    await s.mk('a', { cwd: d })
    await go(s.a.reorder(['a']))
    await go(s.a.remove('a'))
    expect(existsSync(join(d, 'AGENTS.md'))).toBe(true)
    expect(await go(s.a.list())).toEqual([])
    expect(s.raw.prepare('SELECT COUNT(*) AS n FROM agent_order').get()).toEqual({ n: 0 })
  })

  it("spawnArgs: tools with piano's five, never a prompt; none without; not for subagents or unknown folders", async () => {
    const s = setup()
    const a = await s.mk('t', { instructions: 'Hello body', body: 'sub prompt', tools: ['read', 'bash'] })
    expect(await go(s.a.spawnArgs(a.folder))).toEqual([
      '--tools',
      'read,bash,new_chat,send_chat,list_targets,list_chats,questionnaire',
    ])
    const p = await s.mk('p')
    expect(await go(s.a.spawnArgs(p.folder))).toEqual([])
    const sub = await s.mk('sub', { mode: 'subagent', tools: ['read'] })
    expect(await go(s.a.spawnArgs(sub.folder))).toEqual([])
    expect(await go(s.a.spawnArgs(s.dir('other')))).toEqual([])
    expect(existsSync(p.folder)).toBe(true) // default folder created on first spawn
  })

  it('stamp follows the pi-config generation', async () => {
    const s = setup()
    const st = s.a.stamp()
    await go(s.cfg.instructions.put('x'))
    expect(s.a.stamp()).not.toBe(st)
  })

  it('create writes AGENTS.md only for non-empty instructions; an existing one is left alone', async () => {
    const s = setup()
    const a = await s.mk('a', { instructions: 'Be a' })
    expect(readFileSync(join(a.folder, 'AGENTS.md'), 'utf8')).toBe('Be a')
    expect(a.instructions).toBe('Be a')
    const b = await s.mk('b', { instructions: '' })
    expect(existsSync(join(b.folder, 'AGENTS.md'))).toBe(false)
    const d = s.dir('has')
    writeFileSync(join(d, 'AGENTS.md'), 'mine')
    const c = await s.mk('c', { cwd: d })
    expect(c.instructions).toBe('mine')
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('mine')
  })

  it('update writes AGENTS.md only when instructions are sent and differ; cwd change alone never writes', async () => {
    const s = setup()
    const d = s.dir('has')
    const e = s.dir('other')
    writeFileSync(join(d, 'AGENTS.md'), 'mine')
    await s.mk('a', { cwd: d })
    await go(s.a.update('a', { name: 'a', description: 'x', cwd: d }))
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('mine')
    await go(s.a.update('a', { name: 'a', description: 'x', cwd: e }))
    expect(existsSync(join(e, 'AGENTS.md'))).toBe(false)
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('mine')
    await go(s.a.update('a', { name: 'a', description: 'x', cwd: e, instructions: '' }))
    expect(existsSync(join(e, 'AGENTS.md'))).toBe(false) // never creates an empty file
    await go(s.a.update('a', { name: 'a', description: 'x', cwd: d, instructions: '' }))
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('') // clearing writes ''
    expect((await go(s.a.get('a'))).instructions).toBe('')
  })

  it('a symlinked AGENTS.md keeps its link', async () => {
    const s = setup()
    const d = s.dir('ln')
    const real = join(s.root, 'real.md')
    writeFileSync(real, 'old')
    symlinkSync(real, join(d, 'AGENTS.md'))
    await s.mk('a', { cwd: d })
    await go(s.a.update('a', { name: 'a', description: 'x', cwd: d, instructions: 'new' }))
    expect(lstatSync(join(d, 'AGENTS.md')).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, 'utf8')).toBe('new')
  })

  it('a body edit writes only the agent file', async () => {
    const s = setup()
    const d = s.dir('b')
    writeFileSync(join(d, 'AGENTS.md'), 'mine')
    await s.mk('a', { cwd: d, body: 'one' })
    const r = await go(s.a.update('a', { name: 'a', description: 'x', cwd: d, body: 'two' }))
    expect(r.body).toBe('two')
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('mine')
    expect(readFileSync(join(s.agentDir, 'agents', 'a.md'), 'utf8')).toContain('two')
  })

  it('mode: all and a missing mode load as primary', async () => {
    const s = setup()
    mkdirSync(join(s.agentDir, 'agents'), { recursive: true })
    writeFileSync(join(s.agentDir, 'agents', 'x.md'), '---\nname: x\ndescription: d\nmode: all\n---\n')
    writeFileSync(join(s.agentDir, 'agents', 'y.md'), '---\nname: y\ndescription: d\n---\n')
    expect((await go(s.a.list())).map((a) => a.mode)).toEqual(['primary', 'primary'])
  })

  it('update: a cwd change plus instructions in one save writes the new folder only', async () => {
    const s = setup()
    const d = s.dir('d')
    const e = s.dir('e')
    writeFileSync(join(d, 'AGENTS.md'), 'old')
    await s.mk('a', { cwd: d })
    const r = await go(s.a.update('a', { name: 'a', description: 'x', cwd: e, instructions: 'new' }))
    expect(r.folder).toBe(e)
    expect(readFileSync(join(e, 'AGENTS.md'), 'utf8')).toBe('new')
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('old')
  })

  it('update: rename + instructions writes the pinned old folder and moves the order row', async () => {
    const s = setup()
    const a = await s.mk('a')
    mkdirSync(a.folder, { recursive: true }) // the default folder exists after the first spawn
    await go(s.a.reorder(['a']))
    const r = await go(s.a.update('a', { name: 'b', description: 'x', instructions: 'hi' }))
    expect(r.id).toBe('b')
    expect(r.folder).toBe(a.folder)
    expect(readFileSync(join(a.folder, 'AGENTS.md'), 'utf8')).toBe('hi')
    expect(s.raw.prepare('SELECT name FROM agent_order').all()).toEqual([{ name: 'b' }])
  })

  it('create over an existing different AGENTS.md overwrites it', async () => {
    const s = setup()
    const d = s.dir('has')
    writeFileSync(join(d, 'AGENTS.md'), 'mine')
    const a = await s.mk('c', { cwd: d, instructions: 'edited' })
    expect(a.instructions).toBe('edited')
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toBe('edited')
  })

  it('a failed AGENTS.md write on create leaves no agent file', async () => {
    const s = setup()
    const d = s.dir('ro')
    mkdirSync(join(d, 'AGENTS.md')) // a directory: the write fails
    expect((await fail(s.a.create({ name: 'z', description: 'x', cwd: d, instructions: 'x' })))._tag).toBe('BadRequest')
    expect(existsSync(join(s.agentDir, 'agents', 'z.md'))).toBe(false)
  })

  it('a primary instructions edit keeps the body', async () => {
    const s = setup()
    await s.mk('a', { body: 'sub prompt' })
    const r = await go(s.a.update('a', { name: 'a', description: 'x', instructions: 'i' }))
    expect(r.body).toBe('sub prompt')
    expect(r.instructions).toBe('i')
  })

  it('a body over 200 000 characters is a 400', async () => {
    const s = setup()
    await s.mk('a')
    const e = await fail(s.a.update('a', { name: 'a', description: 'x', body: 'x'.repeat(200_001) }))
    expect(e._tag).toBe('BadRequest')
    expect(e.message).toContain('200000')
  })

  it('instructionsAt: reads a folder under home, default folder by name, missing = empty, outside refused', async () => {
    const s = setup()
    const d = s.dir('r')
    writeFileSync(join(d, 'AGENTS.md'), 'txt')
    expect(await go(s.a.instructionsAt(d))).toBe('txt')
    expect(await go(s.a.instructionsAt(s.dir('empty')))).toBe('')
    expect(await go(s.a.instructionsAt(join(s.home, 'nope')))).toBe('')
    const a = await s.mk('dflt', { instructions: 'def' })
    expect(await go(s.a.instructionsAt(undefined, 'dflt'))).toBe('def')
    expect(a.folder).toBe(join(realpathSync(s.dataDir), 'agents', 'dflt'))
    expect(await go(s.a.instructionsAt(undefined, '../x'))).toBe('')
    expect((await fail(s.a.instructionsAt(s.root)))._tag).toBe('BadRequest')
    expect((await fail(s.a.instructionsAt('rel')))._tag).toBe('BadRequest')
    const out = join(s.root, 'out')
    mkdirSync(out)
    writeFileSync(join(out, 'AGENTS.md'), 'secret')
    symlinkSync(out, join(s.home, 'link'))
    expect((await fail(s.a.instructionsAt(join(s.home, 'link'))))._tag).toBe('BadRequest')
  })
})
