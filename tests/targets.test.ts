import { Effect } from 'effect'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Agent } from '../shared/types/agent'
import { makeDb, migrate } from '../server/services/Db'
import { makeProjects } from '../server/services/Projects'
import { listTargets, resolveTarget } from '../server/utils/targets'
import { fakeGit } from './fake-git'

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)

describe('new_chat targets', () => {
  it('lists agents, then projects (git or not); no worktrees, no git calls; matches id, label, cwd', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'targets-')))
    const home = join(root, 'home')
    mkdirSync(home)
    const raw = new DatabaseSync(':memory:')
    migrate(raw)
    const db = makeDb(raw)
    const fake = fakeGit()
    const projects = makeProjects(db, fake.exec, { home })
    const repo = join(home, 'api')
    mkdirSync(repo)
    fake.repos.add(repo)
    const plain = join(home, 'Notes')
    mkdirSync(plain)
    const wt = join(root, 'wt')
    mkdirSync(wt)
    fake.worktrees.push({ repo, path: wt, branch: 'feat' })
    const api = await go(projects.create({ path: repo }))
    await go(projects.create({ path: plain }))
    const agents = {
      list: () =>
        Effect.succeed([
          { id: 'general', name: 'General', folder: join(root, 'chats') },
          { id: 'writer', name: 'Writer', folder: join(root, 'w') },
          { id: 'helper', name: 'Helper', mode: 'subagent', folder: join(root, 'h') },
        ] as Agent[]),
    }
    const before = fake.calls.length
    const t = await go(listTargets(projects, agents))
    expect(fake.calls.length).toBe(before)
    expect(t.map((x) => x.id)).toEqual(['agent:general', 'agent:writer', `project:${api.path}`, `project:${plain}`])
    expect(t.map((x) => x.label)).toEqual(['General', 'Writer', 'api', 'Notes'])
    expect(t.map((x) => x.kind)).toEqual(['agent', 'agent', 'project', 'project'])
    expect(resolveTarget(t, 'notes')?.cwd).toBe(plain)
    expect(resolveTarget(t, repo)?.kind).toBe('project')
    expect(resolveTarget(t, wt)).toBeUndefined()
    expect(resolveTarget(t, 'nope')).toBeUndefined()
  })
})
