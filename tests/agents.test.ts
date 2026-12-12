import { Effect } from 'effect'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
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

  it("spawnArgs: body file + tools with piano's three; none without; not for subagents or unknown folders", async () => {
    const s = setup()
    const a = await s.mk('t', { instructions: 'Hello body', tools: ['read', 'bash'] })
    const args = await go(s.a.spawnArgs(a.folder))
    expect(args[0]).toBe('--append-system-prompt')
    expect(readFileSync(args[1]!, 'utf8')).toBe('Hello body\n')
    expect(args.slice(2)).toEqual(['--tools', 'read,bash,new_chat,send_chat,questionnaire'])
    const p = await s.mk('p')
    expect(await go(s.a.spawnArgs(p.folder))).toEqual([])
    const sub = await s.mk('sub', { mode: 'subagent', tools: ['read'] })
    expect(await go(s.a.spawnArgs(sub.folder))).toEqual([])
    expect(await go(s.a.spawnArgs(s.dir('other')))).toEqual([])
    expect(existsSync(p.folder)).toBe(true) // default folder created on first spawn
  })

  it('stamp changes with the generation and with the agent body/tools', async () => {
    const s = setup()
    const a = await s.mk('t', { instructions: 'one' })
    const st = s.a.stamp(a)
    await go(s.cfg.instructions.put('x'))
    expect(s.a.stamp(a)).not.toBe(st)
    expect(s.a.stamp({ ...a, instructions: 'two' })).not.toBe(s.a.stamp(a))
  })
})
