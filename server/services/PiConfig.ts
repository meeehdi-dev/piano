import { Context, Effect, Layer } from 'effect'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readlinkSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Agent, AgentInput, AgentMode } from '../../shared/types/agent'
import type { LibraryInput, LibraryItem, SkillInput } from '../../shared/types/library'
import type { PianoSettings, PiSettings, SettingsResponse } from '../../shared/types/settings'
import {
  frontmatterErrorText,
  parseFrontmatter,
  serializeFrontmatter,
  spliceFrontmatter,
  type FmAttrs,
} from '../utils/frontmatter'
import { BadRequest, Conflict, NotFound } from './Errors'
import { AppConfig } from './Config'
import { defaultAgentDir } from './Trust'

/** File / folder names under the agent dir: lowercase slug, so a URL id can never leave its directory. */
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(s)
const MAX_TEXT = 200_000
const MODES: readonly AgentMode[] = ['primary', 'subagent']

/** <dir>/AGENTS.md (pi loads it natively), '' when missing/unreadable. */
export const readAgentsFile = (dir: string) => {
  try {
    return readFileSync(join(dir, 'AGENTS.md'), 'utf8')
  } catch {
    return ''
  }
}

/** Atomic write: temp file in the same folder as the real target (symlinks are followed), then rename. Creates parent folders; no temp file is left on failure. */
export const writeFileAtomic = (file: string, text: string): void => {
  // a symlinked file (dotfiles) keeps its link: temp + rename happen beside the real target
  try {
    file = realpathSync(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  mkdirSync(dirname(file), { recursive: true })
  const tmp = join(dirname(file), `.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(tmp, text)
    renameSync(tmp, file)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

/** pi's documented defaults (settings.md). */
const SETTINGS_DEFAULTS: PiSettings = {
  defaultProvider: null,
  defaultModel: null,
  defaultThinkingLevel: 'medium',
  steeringMode: 'one-at-a-time',
  followUpMode: 'one-at-a-time',
  retry: { enabled: true, maxRetries: 3, baseDelayMs: 2000, maxAgentDelayMs: 60000 },
  compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
}

type Check = (v: unknown) => boolean
const nat: Check = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0
const bool: Check = (v) => typeof v === 'boolean'
const text: Check = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 200
const oneOf =
  (all: string[]): Check =>
  (v) =>
    typeof v === 'string' && all.includes(v)
const QUEUE = oneOf(['all', 'one-at-a-time'])
/** Allow-list: top-level key or `group.key` → value check. */
const ALLOWED: Record<string, Check> = {
  defaultProvider: text,
  defaultModel: text,
  defaultThinkingLevel: oneOf(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
  steeringMode: QUEUE,
  followUpMode: QUEUE,
  'retry.enabled': bool,
  'retry.maxRetries': nat,
  'retry.baseDelayMs': nat,
  'retry.maxAgentDelayMs': nat,
  'compaction.enabled': bool,
  'compaction.reserveTokens': nat,
  'compaction.keepRecentTokens': nat,
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Flattens a patch to `dotted.key → value`; unknown keys or invalid values → message. */
const flatten = (patch: unknown): Record<string, unknown> | string => {
  if (!isObj(patch)) return 'Body must be an object'
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    const entries =
      k === 'retry' || k === 'compaction'
        ? isObj(v)
          ? Object.entries(v).map(([s, x]) => [`${k}.${s}`, x] as const)
          : null
        : [[k, v] as const]
    if (!entries) return `${k} must be an object`
    for (const [key, val] of entries) {
      const check = ALLOWED[key]
      if (!check) return `Unknown setting: ${key}`
      if (val !== null && !check(val)) return `Invalid value for ${key}`
      out[key] = val
    }
  }
  return out
}

const str = (a: FmAttrs, k: string): string | undefined => {
  const v = a[k]
  if (v === undefined) return undefined
  if (typeof v !== 'string') throw new Error(`${k} must be text`)
  return v === '' ? undefined : v
}

export const makePiConfig = (opts: { agentDir: string; dataDir: string; homeDir?: string }) => {
  const { agentDir, dataDir } = opts
  const P = {
    settings: join(agentDir, 'settings.json'),
    lock: join(agentDir, 'settings.json.lock'),
    instructions: join(agentDir, 'AGENTS.md'),
    skills: join(agentDir, 'skills'),
    agentsSkills: join(opts.homeDir ?? homedir(), '.agents', 'skills'),
    prompts: join(agentDir, 'prompts'),
    agents: join(agentDir, 'agents'),
    piano: join(dataDir, 'settings.json'),
  }
  let generation = 0
  /** Every piano write to a pi config file bumps this; pooled processes spawned with an older value are released when idle. */
  const write = (file: string, t: string) => {
    writeFileAtomic(file, t)
    generation++
  }
  const tryWrite = <A>(what: string, f: () => A) =>
    Effect.try({ try: f, catch: () => new BadRequest({ message: `Could not write ${what}` }) })
  const read = (file: string): string | undefined => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return undefined
    }
  }
  // statSync follows symlinks: skill folders may be links into dotfiles
  const dirs = (root: string) => {
    try {
      return readdirSync(root)
        .filter((n) => validId(n) && statSync(join(root, n), { throwIfNoEntry: false })?.isDirectory())
        .sort()
    } catch {
      return []
    }
  }
  const mds = (root: string) => {
    try {
      return readdirSync(root)
        .filter((f) => f.endsWith('.md') && validId(f.slice(0, -3)))
        .map((f) => f.slice(0, -3))
        .sort()
    } catch {
      return []
    }
  }

  // ---- settings.json
  const readSettingsFile = (file = P.settings): { raw: Record<string, unknown>; error?: string } => {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      if (isObj(j)) return { raw: j }
    } catch (e) {
      // only a missing file means "no settings": any other failure must not look empty and get overwritten
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { raw: {} }
    }
    return { raw: {}, error: 'settings.json cannot be read or is not valid JSON' }
  }
  const view = (): SettingsResponse => {
    const { raw, error } = readSettingsFile()
    const get = (key: string): unknown => {
      const [g, s] = key.split('.') as [string, string | undefined]
      const v = s ? (isObj(raw[g]) ? (raw[g] as Record<string, unknown>)[s] : undefined) : raw[g]
      return v !== undefined && ALLOWED[key]!(v) ? v : null
    }
    const settings = { retry: {}, compaction: {} } as Record<string, any>
    for (const key of Object.keys(ALLOWED)) {
      const [g, s] = key.split('.') as [string, string | undefined]
      if (s) settings[g][s] = get(key)
      else settings[g] = get(key)
    }
    return { settings: settings as PiSettings, defaults: SETTINGS_DEFAULTS, ...(error && { error }) }
  }
  /** `mkdir` lock like proper-lockfile: 10 tries × 20 ms, a lock dir older than 10 s is stale. */
  const withLock = <A, E>(f: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      mkdirSync(agentDir, { recursive: true })
      for (let i = 0; ; i++) {
        try {
          mkdirSync(P.lock)
          break
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST')
            return yield* new Conflict({ message: 'Could not lock settings.json' })
          try {
            if (Date.now() - statSync(P.lock).mtimeMs > 10_000) {
              rmSync(P.lock, { recursive: true, force: true })
              continue
            }
          } catch {
            continue
          }
          if (i >= 9) return yield* new Conflict({ message: 'settings.json is locked by another process; try again' })
          yield* Effect.sleep('20 millis')
        }
      }
      return yield* Effect.ensuring(
        f,
        Effect.sync(() => rmSync(P.lock, { recursive: true, force: true })),
      )
    })
  const patchSettings = (patch: unknown): Effect.Effect<SettingsResponse, BadRequest | Conflict> =>
    Effect.gen(function* () {
      const flat = flatten(patch)
      if (typeof flat === 'string') return yield* new BadRequest({ message: flat })
      yield* withLock(
        Effect.gen(function* () {
          const { raw, error } = readSettingsFile()
          if (error) return yield* new Conflict({ message: error })
          for (const [key, val] of Object.entries(flat)) {
            const [g, s] = key.split('.') as [string, string | undefined]
            if (!s) {
              if (val === null) delete raw[g]
              else raw[g] = val
              continue
            }
            const o = isObj(raw[g]) ? (raw[g] as Record<string, unknown>) : {}
            if (val === null) delete o[s]
            else o[s] = val
            if (Object.keys(o).length) raw[g] = o
            else delete raw[g]
          }
          yield* tryWrite('settings.json', () => write(P.settings, JSON.stringify(raw, null, 2) + '\n'))
        }),
      )
      return view()
    })

  // ---- piano's own <dataDir>/settings.json
  const isModel = (v: unknown): v is NonNullable<PianoSettings['titleModel']> =>
    isObj(v) && text(v.provider) && text(v.modelId)
  const pianoView = (): PianoSettings => {
    const { raw, error } = readSettingsFile(P.piano)
    const m = raw.titleModel
    return {
      titleModel: isModel(m) ? { provider: m.provider, modelId: m.modelId } : null,
      // fail safe: an unreadable or broken file may hold `prune: false`, so nothing is pruned
      prune: !error && raw.prune !== false,
      ...(error && { error }),
    }
  }
  // No lock: only piano writes this file, and read + write is one synchronous step.
  const putPiano = (body: unknown): Effect.Effect<PianoSettings, BadRequest | Conflict> =>
    Effect.gen(function* () {
      const { titleModel: m, prune } = isObj(body) && Object.keys(body).length === 1 ? body : {}
      if (!bool(prune) && m !== null && !(isModel(m) && Object.keys(m).length === 2))
        return yield* new BadRequest({
          message: 'Body must be { titleModel: null | { provider, modelId } } or { prune: boolean }',
        })
      const { raw, error } = readSettingsFile(P.piano)
      if (error) return yield* new Conflict({ message: error })
      if (prune === true) delete raw.prune
      else if (prune === false) raw.prune = false
      else if (m === null) delete raw.titleModel
      else raw.titleModel = m
      // not `write`: pi does not read this file, so idle pi processes must not restart
      yield* tryWrite('settings.json', () => writeFileAtomic(P.piano, JSON.stringify(raw, null, 2) + '\n'))
      return pianoView()
    })

  // ---- AGENTS.md
  const textOk = (t: unknown): t is string => typeof t === 'string' && t.length <= MAX_TEXT

  // ---- skills and prompts
  // pi's order (package-manager.js): `<agentDir>/skills` first, then `~/.agents/skills`; on a name collision the first wins.
  // shortcut: one level deep (`<dir>/<name>/SKILL.md`), pi discovers recursively; upgrade if nested skills matter.
  const SKILL_DIRS = [P.skills, P.agentsSkills]
  const skillDir = (n: string) => SKILL_DIRS.find((d) => existsSync(join(d, n, 'SKILL.md'))) ?? P.skills
  const skillFile = (n: string) => join(skillDir(n), n, 'SKILL.md')
  const promptFile = (n: string) => join(P.prompts, `${n}.md`)
  const parseSkill = (name: string, t: string): LibraryItem => {
    try {
      const { attrs, body } = parseFrontmatter(t, { keys: ['name', 'description'] })
      const description = str(attrs, 'description') ?? ''
      if (!description) throw new Error('A skill needs a description')
      return { name, description, body, text: t, dir: skillDir(name) }
    } catch (e) {
      return { name, description: '', body: '', text: t, dir: skillDir(name), error: frontmatterErrorText(e) }
    }
  }
  const parsePrompt = (name: string, t: string): LibraryItem => {
    try {
      const { attrs, body } = parseFrontmatter(t, { keys: ['description'] })
      return { name, description: str(attrs, 'description') ?? '', body }
    } catch (e) {
      return { name, description: '', body: '', error: frontmatterErrorText(e) }
    }
  }
  const getSkill = (n: string) => {
    const t = validId(n) ? read(skillFile(n)) : undefined
    return t === undefined ? undefined : parseSkill(n, t)
  }
  const getPrompt = (n: string) => {
    const t = validId(n) ? read(promptFile(n)) : undefined
    return t === undefined ? undefined : parsePrompt(n, t)
  }
  const found = <T>(label: string, v: T | undefined) =>
    v ? Effect.succeed(v) : Effect.fail(new NotFound({ message: `${label} not found` }))
  /** SKILL.md text from fields (other header keys kept; a broken file is rewritten) or the raw `text`. `from` = current name when renaming. */
  const checkSkill = (name: string, b: Partial<SkillInput>, from = name) =>
    Effect.gen(function* () {
      const bad = (message: string) => new BadRequest({ message })
      if (b.text === undefined) {
        if (typeof b.description !== 'string' || !b.description.trim() || b.description.length > 1024)
          return yield* bad('description is required (max 1024 characters)')
        if (!textOk(b.body)) return yield* bad('body must be text (max 200000 characters)')
        const v = { name, description: b.description.trim() }
        const old = read(skillFile(from))
        try {
          if (old !== undefined) return spliceFrontmatter(old, v, b.body)
        } catch {} // unreadable header: write a fresh one
        return serializeFrontmatter(v, b.body)
      }
      if (!textOk(b.text)) return yield* bad('text must be the SKILL.md text (max 200000 characters)')
      const attrs = yield* Effect.try({
        try: () => parseFrontmatter(b.text as string, { keys: ['name', 'description'] }).attrs,
        catch: (e) => bad(frontmatterErrorText(e)),
      })
      if (typeof attrs.description !== 'string' || !attrs.description.trim())
        return yield* bad('description is required in the SKILL.md header')
      if (attrs.description.length > 1024) return yield* bad('description must be at most 1024 characters')
      if (attrs.name !== undefined && attrs.name !== '' && attrs.name !== name)
        return yield* bad(`name in the header must be "${name}" (the folder name)`)
      return b.text
    })
  const checkPrompt = (b: Partial<LibraryInput>) =>
    Effect.gen(function* () {
      if (typeof b.description !== 'string' || /[\r\n]/.test(b.description) || b.description.length > 1024)
        return yield* new BadRequest({ message: 'description must be one line of text (max 1024)' })
      if (!textOk(b.body)) return yield* new BadRequest({ message: 'body must be text (max 200000 characters)' })
      return { description: b.description.trim(), body: b.body }
    })
  const nameOk = (n: unknown) =>
    validId(n)
      ? Effect.succeed(n)
      : Effect.fail(new BadRequest({ message: 'name must be lowercase letters, digits and dashes (max 64)' }))
  /** Prompt text: splices `description` into an existing file (other keys kept), else a fresh block. */
  const promptText = (name: string, v: { description: string; body: string }) => {
    const old = read(promptFile(name))
    return old === undefined
      ? serializeFrontmatter({ description: v.description }, v.body)
      : spliceFrontmatter(old, { description: v.description || undefined }, v.body)
  }

  const skills = {
    list: () =>
      Effect.sync(() =>
        [...new Set(SKILL_DIRS.flatMap(dirs))].sort().flatMap((n) => {
          const i = getSkill(n)
          return i ? [i] : []
        }),
      ),
    get: (n: string) => found('Skill', getSkill(n)),
    create: (b: Partial<SkillInput>) =>
      Effect.gen(function* () {
        const name = yield* nameOk(b.name)
        const t = yield* checkSkill(name, b)
        if (SKILL_DIRS.some((d) => existsSync(join(d, name))))
          return yield* new BadRequest({ message: 'Skill already exists' })
        yield* tryWrite('skill', () => write(join(P.skills, name, 'SKILL.md'), t))
        return getSkill(name)!
      }),
    /** A new `name` renames the folder (or the symlink to it) in place. */
    update: (name: string, b: Partial<SkillInput>) =>
      Effect.gen(function* () {
        yield* found('Skill', getSkill(name))
        const to = b.name === undefined || b.name === name ? name : yield* nameOk(b.name)
        if (to !== name && SKILL_DIRS.some((d) => existsSync(join(d, to))))
          return yield* new BadRequest({ message: 'Skill already exists' })
        const t = yield* checkSkill(to, b, name)
        yield* tryWrite('skill', () => {
          write(skillFile(name), t)
          if (to !== name) renameSync(join(skillDir(name), name), join(skillDir(name), to))
        })
        return getSkill(to)!
      }),
    remove: (name: string) =>
      Effect.gen(function* () {
        yield* found('Skill', getSkill(name))
        yield* Effect.try({
          try: () => {
            const d = join(skillDir(name), name)
            if (lstatSync(d).isSymbolicLink()) unlinkSync(d)
            else rmSync(d, { recursive: true, force: true })
            generation++
          },
          catch: () => new BadRequest({ message: 'Could not delete skill' }),
        })
        return { ok: true as const }
      }),
  }
  const prompts = {
    list: () =>
      Effect.sync(() =>
        mds(P.prompts).flatMap((n) => {
          const i = getPrompt(n)
          return i ? [i] : []
        }),
      ),
    get: (n: string) => found('Prompt', getPrompt(n)),
    create: (b: Partial<LibraryInput>) =>
      Effect.gen(function* () {
        const name = yield* nameOk(b.name)
        const v = yield* checkPrompt(b)
        if (getPrompt(name)) return yield* new BadRequest({ message: 'Prompt already exists' })
        yield* tryWrite('prompt', () => write(promptFile(name), promptText(name, v)))
        return getPrompt(name)!
      }),
    /** A new `name` renames the file. */
    update: (name: string, b: Partial<LibraryInput>) =>
      Effect.gen(function* () {
        yield* found('Prompt', getPrompt(name))
        const to = b.name === undefined || b.name === name ? name : yield* nameOk(b.name)
        if (to !== name && getPrompt(to)) return yield* new BadRequest({ message: 'Prompt already exists' })
        const v = yield* checkPrompt(b)
        yield* tryWrite('prompt', () => {
          write(promptFile(name), promptText(name, v))
          if (to !== name) renameSync(promptFile(name), promptFile(to))
        })
        return getPrompt(to)!
      }),
    remove: (name: string) =>
      Effect.gen(function* () {
        yield* found('Prompt', getPrompt(name))
        yield* Effect.try({
          try: () => {
            unlinkSync(promptFile(name))
            generation++
          },
          catch: () => new BadRequest({ message: 'Could not delete prompt' }),
        })
        return { ok: true as const }
      }),
  }

  // ---- agent files
  const agentFile = (id: string) => join(P.agents, `${id}.md`)
  const writable = (a: Agent | undefined) =>
    a?.readOnly ? Effect.fail(new BadRequest({ message: a.readOnly })) : Effect.void
  const parseAgent = (id: string, t: string): Agent => {
    const folder = join(dataDir, 'agents', id)
    const base: Agent = {
      id,
      name: id,
      description: '',
      mode: 'primary',
      icon: null,
      cwd: null,
      folder,
      model: null,
      tools: null,
      instructions: '',
      body: '',
      file: agentFile(id),
    }
    const target = (() => {
      try {
        return lstatSync(agentFile(id)).isSymbolicLink() ? readlinkSync(agentFile(id)) : undefined
      } catch {
        return undefined
      }
    })()
    const linkReason = target === undefined ? undefined : `Symlink to ${target}; edit it there`
    try {
      const { attrs, body } = parseFrontmatter(t, {
        keys: ['name', 'description', 'mode', 'icon', 'cwd', 'model', 'tools', 'effort', 'disallowedTools', 'skills'],
      })
      const name = str(attrs, 'name')
      const description = str(attrs, 'description')
      const claude = attrs.effort !== undefined || attrs.disallowedTools !== undefined || attrs.skills !== undefined
      const mode = (
        str(attrs, 'mode') === 'all' ? 'primary' : (str(attrs, 'mode') ?? (claude ? 'subagent' : 'primary'))
      ) as AgentMode
      if (!(MODES as readonly string[]).includes(mode)) throw new Error(`Unknown mode: ${mode}`)
      const cwd = str(attrs, 'cwd') ?? null
      const tl = attrs.tools
      const tools =
        tl === undefined ? null : (Array.isArray(tl) ? tl : tl.split(',')).map((x) => x.trim()).filter(Boolean)
      const effort = str(attrs, 'effort')
      const m = str(attrs, 'model')
      // Display mapping only for Claude-format files; pi-format keeps its raw value (round-trips on save).
      const model = !claude
        ? (m ?? null)
        : !m || m === 'inherit'
          ? null
          : m.includes('/')
            ? m
            : `claude-code/${m}${effort && !m.includes(':') ? `:${effort}` : ''}`
      const a: Agent = {
        ...base,
        name: name ?? id,
        description: description ?? '',
        mode,
        icon: str(attrs, 'icon') ?? null,
        cwd,
        folder: cwd ?? folder,
        model,
        tools: tools?.length ? tools : null,
        body,
      }
      if (!name) a.error = 'name is required'
      else if (!description) a.error = 'description is required'
      if (linkReason || claude)
        a.readOnly = linkReason ?? "Claude Code agent file; edit it in Claude Code's format by hand"
      return a
    } catch (e) {
      return { ...base, error: frontmatterErrorText(e), ...(linkReason ? { readOnly: linkReason } : {}) }
    }
  }
  const getAgent = (id: string) => {
    const t = validId(id) ? read(agentFile(id)) : undefined
    return t === undefined ? undefined : parseAgent(id, t)
  }
  const agentKeys = (a: AgentInput): Record<string, string | string[] | undefined> => ({
    name: a.name,
    description: a.description,
    mode: a.mode || undefined,
    icon: a.icon || undefined,
    cwd: a.cwd || undefined,
    model: a.model || undefined,
    tools: a.tools?.length ? a.tools : undefined,
  })
  const checkAgent = (b: Partial<AgentInput>) =>
    Effect.gen(function* () {
      const bad = (message: string) => new BadRequest({ message })
      if (!validId(b.name)) return yield* bad('name must be lowercase letters, digits and dashes (max 64)')
      if (
        typeof b.description !== 'string' ||
        !b.description.trim() ||
        /[\r\n]/.test(b.description) ||
        b.description.length > 1024
      )
        return yield* bad('description must be one line of text (required, max 1024)')
      if (b.mode !== undefined && !(MODES as readonly string[]).includes(b.mode))
        return yield* bad('mode must be primary or subagent')
      const one = (v: unknown) => v == null || (typeof v === 'string' && !/[\r\n]/.test(v) && v.length <= 500)
      if (!one(b.icon) || !one(b.cwd) || !one(b.model))
        return yield* bad('icon, cwd and model must be one line of text')
      if (
        b.tools != null &&
        (!Array.isArray(b.tools) || b.tools.some((t) => typeof t !== 'string' || !/^[\w.:-]+$/.test(t)))
      )
        return yield* bad('tools must be a list of tool names')
      if (b.body !== undefined && !textOk(b.body)) return yield* bad('body must be text (max 200000 characters)')
      if (b.instructions !== undefined && !textOk(b.instructions))
        return yield* bad('instructions must be text (max 200000 characters)')
      return b as AgentInput
    })
  const agents = {
    /** Every file, unordered beyond the name (the Agents service applies `agent_order`). */
    list: () =>
      Effect.sync(() =>
        mds(P.agents)
          .map((id) => getAgent(id)!)
          .filter(Boolean),
      ),
    get: (id: string) => found('Agent', getAgent(id)),
    create: (b: Partial<AgentInput>) =>
      Effect.gen(function* () {
        const a = yield* checkAgent(b)
        if (existsSync(agentFile(a.name))) return yield* new BadRequest({ message: 'Agent already exists' })
        yield* tryWrite('agent file', () => write(agentFile(a.name), serializeFrontmatter(agentKeys(a), a.body ?? '')))
        return getAgent(a.name)!
      }),
    /** Replaces the managed keys and the body, keeps every other line; a new `name` renames the file. */
    update: (id: string, b: Partial<AgentInput>) =>
      Effect.gen(function* () {
        yield* writable(yield* found('Agent', getAgent(id)))
        const a = yield* checkAgent(b)
        if (a.name !== id && existsSync(agentFile(a.name)))
          return yield* new BadRequest({ message: 'Agent already exists' })
        yield* tryWrite('agent file', () => {
          const old = readFileSync(agentFile(id), 'utf8')
          write(agentFile(a.name), spliceFrontmatter(old, agentKeys(a), a.body ?? parseFrontmatter(old).body))
          if (a.name !== id) unlinkSync(agentFile(id))
        })
        return getAgent(a.name)!
      }),
    /** The file only. */
    remove: (id: string) =>
      Effect.gen(function* () {
        yield* writable(yield* found('Agent', getAgent(id)))
        yield* Effect.try({
          try: () => {
            unlinkSync(agentFile(id))
            generation++
          },
          catch: () => new BadRequest({ message: 'Could not delete agent' }),
        })
        return { ok: true as const }
      }),
  }

  return {
    agentDir,
    writeFileAtomic,
    validId,
    generation: () => generation,
    settings: { get: () => view(), patch: patchSettings },
    piano: { get: pianoView, put: putPiano },
    instructions: {
      get: () => ({ text: read(P.instructions) ?? '' }),
      put: (t: unknown) =>
        Effect.gen(function* () {
          if (!textOk(t)) return yield* new BadRequest({ message: 'text must be a string (max 200000 characters)' })
          yield* tryWrite('AGENTS.md', () => write(P.instructions, t))
          return { text: t }
        }),
    },
    skills,
    prompts,
    agents,
  }
}

export class PiConfig extends Context.Service<PiConfig, ReturnType<typeof makePiConfig>>()('piano/services/PiConfig') {
  static readonly layer = Layer.effect(
    PiConfig,
    Effect.gen(function* () {
      const { dataDir } = yield* AppConfig
      return PiConfig.of(makePiConfig({ agentDir: defaultAgentDir(), dataDir }))
    }),
  )
}
