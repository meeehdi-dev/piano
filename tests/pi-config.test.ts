import { Effect } from 'effect'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makePiConfig, writeFileAtomic } from '../server/services/PiConfig'

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'piano-piconfig-'))
  const agentDir = join(root, 'agent')
  mkdirSync(agentDir)
  const c = makePiConfig({ agentDir, dataDir: join(root, 'data'), homeDir: join(root, 'home') })
  const settings = join(agentDir, 'settings.json')
  return {
    agentDir,
    c,
    settings,
    run: <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(e)).catch(() => undefined),
    ok: <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e),
  }
}
const tag = async <A, E>(e: Effect.Effect<A, E>) => ((await Effect.runPromise(Effect.flip(e))) as { _tag: string })._tag

describe('writeFileAtomic', () => {
  it('writes through a symlink: the link stays, the real file changes', () => {
    const s = setup()
    const real = join(mkdtempSync(join(tmpdir(), 'piano-real-')), 'AGENTS.md')
    writeFileSync(real, 'old')
    const link = join(s.agentDir, 'AGENTS.md')
    symlinkSync(real, link)
    writeFileAtomic(link, 'new')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, 'utf8')).toBe('new')
    writeFileAtomic(join(s.agentDir, 'fresh.md'), 'x') // missing file: plain create
    expect(readFileSync(join(s.agentDir, 'fresh.md'), 'utf8')).toBe('x')
  })
})

describe('settings', () => {
  it('patches allow-listed keys, keeps unknown and nested keys, null deletes', async () => {
    const s = setup()
    writeFileSync(
      s.settings,
      JSON.stringify({
        packages: ['a'],
        retry: { provider: { maxRetries: 0 }, maxRetries: 5 },
        modelOverrides: { x: 1 },
      }),
    )
    const r = await s.ok(s.c.settings.patch({ defaultModel: 'm', retry: { enabled: false, maxRetries: null } }))
    expect(r.settings).toMatchObject({ defaultModel: 'm', retry: { enabled: false, maxRetries: null } })
    expect(JSON.parse(readFileSync(s.settings, 'utf8'))).toEqual({
      packages: ['a'],
      retry: { provider: { maxRetries: 0 }, enabled: false },
      modelOverrides: { x: 1 },
      defaultModel: 'm',
    })
    expect(readFileSync(s.settings, 'utf8').endsWith('}\n')).toBe(true)
    await s.ok(s.c.settings.patch({ defaultModel: null }))
    expect(JSON.parse(readFileSync(s.settings, 'utf8')).defaultModel).toBeUndefined()
    expect(existsSync(`${s.settings}.lock`)).toBe(false)
  })
  it('rejects non-allow-listed keys and bad values (400)', async () => {
    const s = setup()
    expect(await tag(s.c.settings.patch({ packages: [] }))).toBe('BadRequest')
    expect(await tag(s.c.settings.patch({ retry: { provider: 1 } }))).toBe('BadRequest')
    expect(await tag(s.c.settings.patch({ steeringMode: 'x' }))).toBe('BadRequest')
    expect(existsSync(s.settings)).toBe(false)
  })
  it('broken JSON → 409 and the file is untouched', async () => {
    const s = setup()
    writeFileSync(s.settings, '{ nope')
    expect(await tag(s.c.settings.patch({ defaultModel: 'm' }))).toBe('Conflict')
    expect(readFileSync(s.settings, 'utf8')).toBe('{ nope')
    expect(s.c.settings.get().error).toBeTruthy()
  })
  it('busy lock → 409; stale lock is removed', async () => {
    const s = setup()
    const lock = `${s.settings}.lock`
    mkdirSync(lock)
    expect(await tag(s.c.settings.patch({ defaultModel: 'm' }))).toBe('Conflict')
    const old = new Date(Date.now() - 20_000)
    utimesSync(lock, old, old)
    await s.ok(s.c.settings.patch({ defaultModel: 'm' }))
    expect(JSON.parse(readFileSync(s.settings, 'utf8')).defaultModel).toBe('m')
  })
})

describe('files', () => {
  it('AGENTS.md round-trips and bumps generation', async () => {
    const s = setup()
    expect(s.c.instructions.get().text).toBe('')
    const g = s.c.generation()
    await s.ok(s.c.instructions.put('hi'))
    expect(s.c.instructions.get().text).toBe('hi')
    expect(s.c.generation()).toBe(g + 1)
    expect(await tag(s.c.instructions.put(5))).toBe('BadRequest')
  })
  it('skills: both dirs, pi precedence, symlinks', async () => {
    const s = setup()
    const sk = (d: string) => `---\nname: ${d}\ndescription: from ${d}\n---\n`
    const home = join(s.agentDir, '..', 'home', '.agents', 'skills')
    mkdirSync(join(s.agentDir, 'skills/dup'), { recursive: true })
    writeFileSync(join(s.agentDir, 'skills/dup/SKILL.md'), sk('dup').replace('from dup', 'pi'))
    mkdirSync(join(home, 'dup'), { recursive: true })
    writeFileSync(join(home, 'dup/SKILL.md'), sk('dup').replace('from dup', 'agents'))
    const real = join(s.agentDir, '..', 'dotfiles', 'linked')
    mkdirSync(real, { recursive: true })
    writeFileSync(join(real, 'SKILL.md'), sk('linked'))
    symlinkSync(real, join(home, 'linked'))
    const list = await s.ok(s.c.skills.list())
    expect(list.map((i) => [i.name, i.description, i.dir])).toEqual([
      ['dup', 'pi', join(s.agentDir, 'skills')],
      ['linked', 'from linked', home],
    ])
    await s.ok(s.c.skills.update('linked', { text: sk('linked') + 'more\n' }))
    expect(lstatSync(join(home, 'linked')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(real, 'SKILL.md'), 'utf8')).toContain('more')
    expect(await tag(s.c.skills.create({ name: 'linked', text: sk('linked') }))).toBe('BadRequest')
    await s.ok(s.c.skills.remove('linked'))
    expect(existsSync(join(home, 'linked'))).toBe(false)
    expect(existsSync(join(real, 'SKILL.md'))).toBe(true)
  })
  it('skills: create, validate, update, delete the folder', async () => {
    const s = setup()
    const text = '---\nname: my-skill\ndescription: Does it\n---\n\nSteps\n'
    expect((await s.ok(s.c.skills.create({ name: 'my-skill', text }))).body).toBe('Steps')
    expect(await tag(s.c.skills.create({ name: 'my-skill', text }))).toBe('BadRequest')
    expect(await tag(s.c.skills.create({ name: '../x', text }))).toBe('BadRequest')
    expect(await tag(s.c.skills.update('my-skill', { text: '---\nname: other\ndescription: d\n---\n' }))).toBe(
      'BadRequest',
    )
    await s.ok(s.c.skills.update('my-skill', { text: text + 'more\n' }))
    expect(existsSync(join(s.agentDir, 'skills/my-skill/SKILL.md'))).toBe(true)
    await s.ok(s.c.skills.remove('my-skill'))
    expect(existsSync(join(s.agentDir, 'skills/my-skill'))).toBe(false)
    expect(await tag(s.c.skills.get('my-skill'))).toBe('NotFound')
  })
  it('skills: fields splice the header and keep other keys', async () => {
    const s = setup()
    const f = join(s.agentDir, 'skills/fs/SKILL.md')
    expect(await tag(s.c.skills.create({ name: 'fs', description: ' ', body: 'x' }))).toBe('BadRequest')
    const c = await s.ok(s.c.skills.create({ name: 'fs', description: 'Does it', body: 'Steps' }))
    expect([c.description, c.body]).toEqual(['Does it', 'Steps'])
    writeFileSync(f, '---\nname: fs\ndescription: old\nlicense: MIT\n---\n\nOld\n')
    await s.ok(s.c.skills.update('fs', { description: 'New: one', body: 'Body' }))
    expect(readFileSync(f, 'utf8')).toBe('---\nname: fs\ndescription: "New: one"\nlicense: MIT\n---\n\nBody\n')
    await s.ok(s.c.skills.create({ name: 'taken', description: 'd', body: '' }))
    expect(await tag(s.c.skills.update('fs', { name: 'taken', description: 'd', body: '' }))).toBe('BadRequest')
    expect(await tag(s.c.skills.update('fs', { name: 'Bad Name', description: 'd', body: '' }))).toBe('BadRequest')
    const r = await s.ok(s.c.skills.update('fs', { name: 'fs2', description: 'd', body: 'B' }))
    expect([r.name, existsSync(join(s.agentDir, 'skills/fs'))]).toEqual(['fs2', false])
    expect(readFileSync(join(s.agentDir, 'skills/fs2/SKILL.md'), 'utf8')).toContain('name: fs2\n')
  })
  it('prompts: rename moves the file', async () => {
    const s = setup()
    await s.ok(s.c.prompts.create({ name: 'a', description: 'd', body: 'x' }))
    await s.ok(s.c.prompts.create({ name: 'b', description: 'd', body: 'y' }))
    expect(await tag(s.c.prompts.update('a', { name: 'b', description: 'd', body: 'x' }))).toBe('BadRequest')
    const r = await s.ok(s.c.prompts.update('a', { name: 'c', description: 'e', body: 'z' }))
    expect([r.name, r.description, r.body]).toEqual(['c', 'e', 'z'])
    expect(existsSync(join(s.agentDir, 'prompts/a.md'))).toBe(false)
  })
  it('prompts: update splices description and keeps other keys', async () => {
    const s = setup()
    mkdirSync(join(s.agentDir, 'prompts'))
    writeFileSync(join(s.agentDir, 'prompts/p.md'), '---\ndescription: old\nargument-hint: <x>\n---\n\nbody\n')
    await s.ok(s.c.prompts.update('p', { description: 'new', body: 'b2' }))
    expect(readFileSync(join(s.agentDir, 'prompts/p.md'), 'utf8')).toBe(
      '---\ndescription: new\nargument-hint: <x>\n---\n\nb2\n',
    )
    await s.ok(s.c.prompts.create({ name: 'q', description: 'd', body: 'x' }))
    expect((await s.ok(s.c.prompts.list())).map((p) => p.name)).toEqual(['p', 'q'])
  })
  it('agents: parse, error listing, update keeps unknown keys, rename, delete', async () => {
    const s = setup()
    mkdirSync(join(s.agentDir, 'agents'))
    writeFileSync(join(s.agentDir, 'agents/bad.md'), '---\nname: bad\n---\nx\n')
    writeFileSync(
      join(s.agentDir, 'agents/sub.md'),
      '---\nname: sub\ndescription: D\nmode: subagent\ntools: read, bash\nextra: keep\n---\n\nHello\n',
    )
    const list = await s.ok(s.c.agents.list())
    expect(list.find((a) => a.id === 'bad')?.error).toBeTruthy()
    expect(list.find((a) => a.id === 'sub')).toMatchObject({
      mode: 'subagent',
      tools: ['read', 'bash'],
      body: 'Hello',
      cwd: null,
    })
    const u = await s.ok(
      s.c.agents.update('sub', { name: 'sub2', description: 'D2', mode: 'primary', cwd: '/x', body: 'Bye' }),
    )
    expect(u).toMatchObject({ id: 'sub2', mode: 'primary', cwd: '/x', folder: '/x', tools: null, body: 'Bye' })
    const t = readFileSync(join(s.agentDir, 'agents/sub2.md'), 'utf8')
    expect(t).toContain('extra: keep')
    expect(existsSync(join(s.agentDir, 'agents/sub.md'))).toBe(false)
    expect(await tag(s.c.agents.create({ name: 'sub2', description: 'x' }))).toBe('BadRequest')
    await s.ok(s.c.agents.remove('sub2'))
    expect(existsSync(join(s.agentDir, 'agents/sub2.md'))).toBe(false)
  })
  it('agents: pi-format model is kept raw and round-trips on save', async () => {
    const s = setup()
    mkdirSync(join(s.agentDir, 'agents'))
    writeFileSync(join(s.agentDir, 'agents/pf.md'), '---\nname: pf\ndescription: D\nmodel: sonnet\n---\nB\n')
    const a = (await s.ok(s.c.agents.list())).find((x) => x.id === 'pf')!
    expect(a).toMatchObject({ model: 'sonnet' })
    expect(a.readOnly).toBeUndefined()
    await s.ok(s.c.agents.update('pf', { name: 'pf', description: 'D', model: a.model }))
    expect(readFileSync(join(s.agentDir, 'agents/pf.md'), 'utf8')).toContain('model: sonnet')
  })
  it('agents: Claude-format and symlinked files are read-only subagents', async () => {
    const s = setup()
    const dir = join(s.agentDir, 'agents')
    mkdirSync(dir)
    const cl = '---\nname: cl\ndescription: D\nmodel: sonnet\neffort: high\n---\nBody\n'
    writeFileSync(join(dir, 'cl.md'), cl)
    writeFileSync(join(dir, 'inh.md'), '---\nname: inh\ndescription: D\nmodel: inherit\nskills: a\n---\n')
    const real = join(mkdtempSync(join(tmpdir(), 'piano-real-')), 'ln.md')
    const ln = '---\nname: ln\ndescription: D\nmodel: openai/gpt-5\n---\nB\n'
    writeFileSync(real, ln)
    symlinkSync(real, join(dir, 'ln.md'))
    const list = await s.ok(s.c.agents.list())
    const get = (id: string) => list.find((a) => a.id === id)!
    expect(get('cl')).toMatchObject({ mode: 'subagent', model: 'claude-code/sonnet:high' })
    expect(get('cl').readOnly).toBeTruthy()
    expect(get('inh')).toMatchObject({ mode: 'subagent', model: null })
    expect(get('ln')).toMatchObject({ mode: 'primary', model: 'openai/gpt-5' })
    expect(get('ln').readOnly).toBeTruthy()
    for (const [id, text] of [
      ['cl', cl],
      ['ln', ln],
    ] as const) {
      expect(await tag(s.c.agents.update(id, { name: id, description: 'X' }))).toBe('BadRequest')
      expect(await tag(s.c.agents.remove(id))).toBe('BadRequest')
      expect(readFileSync(join(dir, `${id}.md`), 'utf8')).toBe(text)
    }
    expect(lstatSync(join(dir, 'ln.md')).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, 'utf8')).toBe(ln)
  })
})

describe('piano settings', () => {
  const model = { provider: 'anthropic', modelId: 'claude-haiku' }
  const piano = () => {
    const s = setup()
    const dir = join(s.agentDir, '..', 'data')
    const file = join(dir, 'settings.json')
    const put = (text: string) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, text)
    }
    return { ...s, file, put, json: () => JSON.parse(readFileSync(file, 'utf8')) }
  }
  it('missing file → Automatic, prune on', () => {
    expect(piano().c.piano.get()).toEqual({ titleModel: null, prune: true })
  })
  it('write/read round trip', async () => {
    const s = piano()
    expect(await s.ok(s.c.piano.put({ titleModel: model }))).toEqual({ titleModel: model, prune: true })
    expect(s.c.piano.get()).toEqual({ titleModel: model, prune: true })
    expect(s.json()).toEqual({ titleModel: model })
  })
  it('keeps unknown keys; null deletes only titleModel', async () => {
    const s = piano()
    s.put('{ "other": { "a": 1 } }')
    await s.ok(s.c.piano.put({ titleModel: model }))
    expect(s.json()).toEqual({ other: { a: 1 }, titleModel: model })
    expect(await s.ok(s.c.piano.put({ titleModel: null }))).toEqual({ titleModel: null, prune: true })
    expect(s.json()).toEqual({ other: { a: 1 } })
  })
  it('prune: false is stored, true deletes the key; other keys stay', async () => {
    const s = piano()
    s.put(JSON.stringify({ other: 1, titleModel: model }))
    expect(await s.ok(s.c.piano.put({ prune: false }))).toEqual({ titleModel: model, prune: false })
    expect(s.c.piano.get().prune).toBe(false)
    expect(s.json()).toEqual({ other: 1, titleModel: model, prune: false })
    await s.ok(s.c.piano.put({ titleModel: null }))
    expect(s.json()).toEqual({ other: 1, prune: false })
    expect(await s.ok(s.c.piano.put({ prune: true }))).toEqual({ titleModel: null, prune: true })
    expect(s.json()).toEqual({ other: 1 })
  })
  it('non-boolean prune in the file → on', () => {
    const s = piano()
    for (const bad of ['null', '0', '"false"']) {
      s.put(`{ "prune": ${bad} }`)
      expect(s.c.piano.get()).toEqual({ titleModel: null, prune: true })
    }
  })
  it('bad bodies → BadRequest, no file created', async () => {
    const s = piano()
    for (const body of [
      undefined,
      null,
      [],
      {},
      { titleModel: null, other: 1 },
      { titleModel: 'm' },
      { titleModel: { provider: 'p' } },
      { titleModel: { provider: 'p', modelId: ' ' } },
      { titleModel: { provider: 1, modelId: 'm' } },
      { titleModel: { provider: 'p', modelId: 'x'.repeat(201) } },
      { titleModel: { ...model, extra: 1 } },
      { other: true },
      { prune: null },
      { prune: 'false' },
      { prune: 0 },
      { prune: false, titleModel: null },
      { prune: false, other: 1 },
    ])
      expect(await tag(s.c.piano.put(body))).toBe('BadRequest')
    expect(existsSync(s.file)).toBe(false)
  })
  it('broken JSON → error and prune off on read, Conflict on write, file unchanged', async () => {
    const s = piano()
    s.put('{ nope')
    expect(s.c.piano.get()).toEqual({ titleModel: null, prune: false, error: expect.any(String) })
    expect(await tag(s.c.piano.put({ titleModel: model }))).toBe('Conflict')
    expect(await tag(s.c.piano.put({ prune: true }))).toBe('Conflict')
    expect(readFileSync(s.file, 'utf8')).toBe('{ nope')
  })
  it('unreadable file (a directory) → error and prune off on read, Conflict on write, nothing overwritten', async () => {
    const s = piano()
    for (const dir of [s.file, s.settings]) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'keep'), 'x')
    }
    expect(s.c.piano.get()).toEqual({ titleModel: null, prune: false, error: expect.any(String) })
    expect(await tag(s.c.piano.put({ titleModel: model }))).toBe('Conflict')
    expect(await tag(s.c.piano.put({ prune: true }))).toBe('Conflict')
    expect(s.c.settings.get().error).toEqual(expect.any(String))
    expect(await tag(s.c.settings.patch({ defaultModel: 'm' }))).toBe('Conflict')
    for (const dir of [s.file, s.settings]) expect(readFileSync(join(dir, 'keep'), 'utf8')).toBe('x')
  })
  it('bad titleModel shape → Automatic, no error', () => {
    const s = piano()
    for (const bad of ['"m"', '{ "provider": "p" }', '{ "provider": "p", "modelId": 3 }']) {
      s.put(`{ "titleModel": ${bad} }`)
      expect(s.c.piano.get()).toEqual({ titleModel: null, prune: true })
    }
  })
  it('leaves generation() and pi’s settings.json alone', async () => {
    const s = piano()
    writeFileSync(s.settings, '{"defaultModel":"m"}')
    const g = s.c.generation()
    await s.ok(s.c.piano.put({ titleModel: model }))
    expect(s.c.generation()).toBe(g)
    expect(readFileSync(s.settings, 'utf8')).toBe('{"defaultModel":"m"}')
  })
})
