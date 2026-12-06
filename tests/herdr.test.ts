import { Effect } from 'effect'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeHerdr } from '../server/services/Herdr'

const FAKE = resolve(__dirname, 'fixtures/fake-herdr.mjs')
chmodSync(FAKE, 0o755)

const SESSIONS_UP = { sessions: [{ default: true, name: 'default', running: true, session_dir: '/h/.config/herdr', socket_path: '/h/.config/herdr/herdr.sock' }] }
const ok = (result: unknown) => ({ out: { id: 'cli:x', result } })
const FILE = '/h/.pi/agent/sessions/--r--/2026_abc.jsonl'
const agentList = {
  type: 'agent_list',
  agents: [
    { agent: 'pi', agent_session: { agent: 'pi', kind: 'path', source: 'herdr:pi', value: FILE }, agent_status: 'working', cwd: '/r', pane_id: 'w5F:p1', tab_id: 'w5F:t1', workspace_id: 'w5F' },
    { agent: 'claude', agent_status: 'idle', cwd: '/c', pane_id: 'w3W:pZ', tab_id: 'w3W:tK', workspace_id: 'w3W' },
    { agent: 'pi', agent_status: 'idle', cwd: '/n', pane_id: 'w9:p1', tab_id: 'w9:t1', workspace_id: 'w9' },
  ],
}
const workspaces = {
  type: 'workspace_list',
  workspaces: [
    { workspace_id: 'w37', label: 'wt', worktree: { checkout_path: '/h/.herdr/worktrees/repo/b', is_linked_worktree: true, repo_root: '/r/repo' } },
    { workspace_id: 'w3Y', label: 'repo', worktree: { checkout_path: '/r/repo', is_linked_worktree: false, repo_root: '/r/repo' } },
  ],
}

let dir: string
const setup = (script: Record<string, unknown>) => {
  dir = mkdtempSync(join(tmpdir(), 'fake-herdr-'))
  const log = join(dir, 'log'); const sc = join(dir, 'script.json')
  writeFileSync(log, ''); writeFileSync(sc, JSON.stringify({ 'session list': { out: SESSIONS_UP }, ...script }))
  process.env.FAKE_HERDR_LOG = log; process.env.FAKE_HERDR_SCRIPT = sc
  const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; env: string[] })
  return { h: makeHerdr(FAKE), calls }
}
afterEach(() => { delete process.env.FAKE_HERDR_LOG; delete process.env.FAKE_HERDR_SCRIPT })

const go = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const fail = async <A, E>(e: Effect.Effect<A, E>) => (await Effect.runPromise(Effect.flip(e))) as any

const FORBIDDEN = ['--session', 'close', 'remove', '--trust-repository', 'install', 'stop']
const clean = (calls: Array<{ args: string[] }>) => {
  for (const c of calls) for (const f of FORBIDDEN) expect(c.args).not.toContain(f)
}

describe('offline detection', () => {
  it('default.running=false → status offline', async () => {
    const { h } = setup({ 'session list': { out: { sessions: [{ default: true, running: false }] } } })
    expect(await go(h.status())).toBe('offline')
  })
  it('no pre-flight: a call is just the call; connection failure → offline', async () => {
    const { h, calls } = setup({ 'workspace list': { err: 'failed to connect to herdr socket', code: 1 } })
    expect((await fail(h.ensureWorkspace('/r/repo', 'repo')))._tag).toBe('HerdrOffline')
    expect(calls().map((c) => c.args[0])).toEqual(['workspace'])
  })
  it('writes pre-flight session list; reads do not', async () => {
    const { h, calls } = setup({ 'workspace list': ok({ workspaces: [] }), 'workspace create': ok({ workspace: { workspace_id: 'w1' } }) })
    await go(h.ensureWorkspace('/r/repo', 'repo'))
    expect(calls().map((c) => c.args.slice(0, 2).join(' '))).toEqual(['workspace list', 'session list', 'workspace create'])
  })
  it('writes refuse when the default session is not running', async () => {
    const { h, calls } = setup({
      'session list': { out: { sessions: [{ default: true, running: false }] } },
      'worktree create': ok({ worktree: { path: '/p' } }),
    })
    expect((await fail(h.createWorktree('/r/repo', 'b', 'main', 'b')))._tag).toBe('HerdrOffline')
    expect((await fail(h.openInTerminal('w1', '/r', 'l', 'abc')))._tag).toBe('HerdrOffline')
    expect(calls().map((c) => c.args[0])).toEqual(['session', 'session'])
  })
  it('missing binary → offline', async () => {
    const h = makeHerdr('/nonexistent/herdr')
    expect(await go(h.status())).toBe('offline')
    expect((await fail(h.agentsBySessionFile()))._tag).toBe('HerdrOffline')
  })
  it('running → online, session list only, no --session, no HERDR_ env', async () => {
    process.env.HERDR_PANE_ID = 'w1:p1'
    const { h, calls } = setup({})
    expect(await go(h.status())).toBe('online')
    delete process.env.HERDR_PANE_ID
    expect(calls()).toEqual([{ args: ['session', 'list', '--json'], env: [] }])
  })
})

describe('workspaces and worktrees', () => {
  it('repoRoots: unique, non-linked only', async () => {
    const { h } = setup({ 'workspace list': ok(workspaces) })
    expect(await go(h.repoRoots())).toEqual(['/r/repo'])
  })
  it('ensureWorkspace reuses the primary checkout workspace', async () => {
    const { h, calls } = setup({ 'workspace list': ok(workspaces) })
    expect(await go(h.ensureWorkspace('/r/repo', 'repo'))).toBe('w3Y')
    expect(calls().map((c) => c.args[1])).toEqual(['list'])
  })
  it('ensureWorkspace creates with --no-focus when absent (linked worktree does not count)', async () => {
    const { h, calls } = setup({
      'workspace list': ok({ workspaces: [workspaces.workspaces[0]] }),
      'workspace create': ok({ workspace: { workspace_id: 'w60' }, tab: {}, root_pane: {} }),
    })
    expect(await go(h.ensureWorkspace('/r/repo', 'repo'))).toBe('w60')
    const c = calls().at(-1)!.args
    expect(c).toEqual(['workspace', 'create', '--cwd', '/r/repo', '--label', 'repo', '--no-focus'])
    clean(calls())
  })
  it('listWorktrees returns linked worktrees only', async () => {
    const { h, calls } = setup({
      'worktree list': ok({
        type: 'worktree_list',
        worktrees: [
          { branch: 'main', is_linked_worktree: false, path: '/r/repo', label: 'repo', open_workspace_id: 'w3Y' },
          { branch: 'feat/x', is_linked_worktree: true, path: '/h/.herdr/worktrees/repo/feat-x', label: 'repo', open_workspace_id: 'w30' },
          { branch: 'staging', is_linked_worktree: true, path: '/h/.herdr/worktrees/repo/staging', label: 'repo' },
        ],
      }),
    })
    expect(await go(h.listWorktrees('/r/repo'))).toEqual([
      { path: '/h/.herdr/worktrees/repo/feat-x', branch: 'feat/x', workspaceId: 'w30' },
      { path: '/h/.herdr/worktrees/repo/staging', branch: 'staging' },
    ])
    expect(calls().at(-1)!.args).toEqual(['worktree', 'list', '--cwd', '/r/repo'])
  })
  it('createWorktree passes branch/base/label and --no-focus', async () => {
    const { h, calls } = setup({
      'worktree create': ok({ type: 'worktree_created', worktree: { path: '/h/.herdr/worktrees/repo/b' }, workspace: { workspace_id: 'w61' } }),
    })
    expect(await go(h.createWorktree('/r/repo', 'b', 'main', 'b'))).toEqual({ path: '/h/.herdr/worktrees/repo/b', branch: 'b', workspaceId: 'w61' })
    expect(calls().at(-1)!.args).toEqual(['worktree', 'create', '--cwd', '/r/repo', '--branch', 'b', '--base', 'main', '--label', 'b', '--no-focus'])
    clean(calls())
  })
  it('createWorktree rejects option-looking values before calling herdr', async () => {
    const { h, calls } = setup({})
    expect((await fail(h.createWorktree('/r/repo', '--force', 'main', 'x')))._tag).toBe('BadRequest')
    expect(calls()).toEqual([])
  })
})

describe('errors', () => {
  it('maps stderr JSON (exit 1) to HerdrError', async () => {
    const { h } = setup({ 'worktree list': { err: { error: { code: 'not_git_worktree', message: 'needs a Git work tree' } }, code: 1 } })
    expect(await fail(h.listWorktrees('/tmp'))).toMatchObject({ _tag: 'HerdrError', code: 'not_git_worktree', message: 'needs a Git work tree' })
  })
  it('exit 2 is a syntax error', async () => {
    const { h } = setup({ 'worktree list': { err: 'bad flag', code: 2 } })
    expect(await fail(h.listWorktrees('/tmp'))).toMatchObject({ _tag: 'HerdrError', code: 'syntax' })
  })
  it('non-JSON stdout → offline', async () => {
    const { h } = setup({ 'workspace list': { out: 'hello' } })
    expect((await fail(h.ensureWorkspace('/r/repo', 'repo')))._tag).toBe('HerdrOffline')
  })
})

describe('agents', () => {
  it('maps pi session file → status/pane/workspace; skips others', async () => {
    const { h } = setup({ 'agent list': ok(agentList) })
    const m = await go(h.agentsBySessionFile())
    expect([...m]).toEqual([[FILE, { status: 'working', paneId: 'w5F:p1', workspaceId: 'w5F' }]])
  })
  it('poller emits to subscribers and stops with the last one', async () => {
    const { h, calls } = setup({ 'agent list': ok(agentList) })
    const seen: any[] = []
    const off = await go(h.subscribe((s) => seen.push(s)))
    await new Promise((r) => setTimeout(r, 400))
    off()
    expect(seen[0].online).toBe(true)
    expect(seen[0].agents.get(FILE).status).toBe('working')
    const n = calls().length
    await new Promise((r) => setTimeout(r, 200))
    expect(calls().length).toBe(n)
  })
})

describe('openInTerminal', () => {
  it('tab create → pane run pi --session → focus workspace + tab (pane run / focus print nothing)', async () => {
    const { h, calls } = setup({
      'tab create': ok({ type: 'tab_created', tab: { tab_id: 'w3Y:t9' }, root_pane: { pane_id: 'w3Y:p9' } }),
      'pane run': {}, // real herdr 0.9.5: exit 0, empty stdout
      'workspace focus': {},
      'tab focus': {},
    })
    const r = await go(h.openInTerminal('w3Y', '/r/repo', 'My chat', '01a24abe-4c4f'))
    expect(r).toEqual({ tabId: 'w3Y:t9', paneId: 'w3Y:p9' })
    const a = calls().map((c) => c.args).filter((x) => x[0] !== 'session')
    expect(a).toEqual([
      ['tab', 'create', '--workspace', 'w3Y', '--cwd', '/r/repo', '--label', 'My chat', '--no-focus'],
      ['pane', 'run', 'w3Y:p9', 'pi --session 01a24abe-4c4f'],
      ['workspace', 'focus', 'w3Y'],
      ['tab', 'focus', 'w3Y:t9'],
    ])
    clean(calls())
  })
  it('rejects session ids that are not plain ids', async () => {
    const { h, calls } = setup({})
    expect((await fail(h.openInTerminal('w1', '/r', 'x', 'a; rm -rf ~')))._tag).toBe('BadRequest')
    expect(calls()).toEqual([])
  })
})
