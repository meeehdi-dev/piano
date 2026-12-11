import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { makeAgents } from '../server/services/Agents'
import { makeDb, migrate } from '../server/services/Db'
import { makeProjects } from '../server/services/Projects'
import { listTargets, resolveTarget } from '../server/utils/targets'
import { fakeGit } from './fake-git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)

describe('new_chat targets', () => {
  it('orders agents (General first), then project folder + repos; no worktrees; matches id, label, cwd', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'targets-')))
    const home = join(root, 'home'); const data = join(root, 'data'); const chats = join(data, 'chats')
    mkdirSync(home); mkdirSync(chats, { recursive: true })
    const raw = new DatabaseSync(':memory:'); migrate(raw)
    const db = makeDb(raw); const fake = fakeGit()
    const projects = makeProjects(db, data, fake.exec); const agents = makeAgents(db, projects, data, chats, home); await go(agents.seedGeneral())
    const repo = join(home, 'api'); mkdirSync(repo); fake.repos.add(repo); fake.branches.add('main')
    const wt = join(root, 'wt'); mkdirSync(wt)
    fake.worktrees.push({ repo, path: wt, branch: 'feat' })
    const w = await go(agents.create({ name: 'Writer' }))
    const p = await go(projects.create('Shop'))
    await go(projects.addRepo(p.id, repo))
    const before = fake.calls.length
    const t = await go(listTargets(projects, agents))
    expect(fake.calls.length).toBe(before) // no git calls
    expect(t.map((x) => x.id)).toEqual(['agent:general', `agent:${w.id}`, `project:${p.id}`, `repo:${p.id}:api`])
    expect(t.map((x) => x.label)).toEqual(['General', 'Writer', 'Shop (folder)', 'Shop/api'])
    expect(t.map((x) => x.kind)).toEqual(['agent', 'agent', 'project', 'repo'])
    expect(resolveTarget(t, 'shop/API')?.id).toBe(`repo:${p.id}:api`)
    expect(resolveTarget(t, `project:${p.id}`)?.label).toBe('Shop (folder)')
    expect(resolveTarget(t, repo)?.kind).toBe('repo')
    expect(resolveTarget(t, wt)).toBeUndefined()
    expect(resolveTarget(t, 'nope')).toBeUndefined()
  })
})
