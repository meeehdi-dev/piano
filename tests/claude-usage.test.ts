import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeUsage } from '../server/services/Usage'

const FAKE = join(__dirname, 'fixtures/fake-claude.mjs')
const MIN = 60_000

// Recorded from claude 2.1.358.
const ANSWER = {
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 60, utilization_precise: 59.4, resets_at: '2026-12-25T13:40:00+00:00' },
    seven_day: { utilization: 32, resets_at: '2026-12-29T07:00:00+00:00' },
  } as unknown,
}
const FIVE = { pct: 60, resetsAt: 1_798_206_000_000 }
const SEVEN = { pct: 32, resetsAt: 1_798_527_600_000 }
const EMPTY = { fiveHour: null, sevenDay: null }

const rig = (extra: NodeJS.ProcessEnv = {}, timeoutMs?: number) => {
  const logFile = join(mkdtempSync(join(tmpdir(), 'piano-usage-')), 'log')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    PI_CLAUDE_CODE_COMMAND: FAKE,
    FAKE_CLAUDE_LOG: logFile,
    FAKE_CLAUDE_ANSWER: JSON.stringify(ANSWER),
    ...extra,
  }
  const clock = { t: 1_000_000 }
  const usage = makeUsage({ env, now: () => clock.t, timeoutMs })
  const log = (): Array<Record<string, any>> =>
    existsSync(logFile)
      ? readFileSync(logFile, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : []
  const starts = () => log().filter((l) => l.kind === 'start')
  const answer = (a: unknown) => (env.FAKE_CLAUDE_ANSWER = JSON.stringify(a))
  return { env, clock, usage, log, starts, answer }
}

const gone = (pid: number) => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  errors.mockRestore()
})

describe('claude usage: request', () => {
  it('returns both windows and lets the process exit by itself', async () => {
    const r = rig()
    expect(await r.usage.get()).toEqual({ state: 'ok', fiveHour: FIVE, sevenDay: SEVEN })
    await vi.waitFor(() => expect(r.log().at(-1)).toEqual({ kind: 'end' }))
    expect(r.starts()[0]!.argv).toEqual([
      ...['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands'],
      ...['--no-session-persistence', '--mcp-config', '{"mcpServers":{}}'],
    ])
    expect(errors).not.toHaveBeenCalled()
  })

  it('uses the Claude login of pi-claude-code, never the API key', async () => {
    const r = rig({ PI_CLAUDE_CODE_CONFIG_DIR: '/cfg/pi', CLAUDE_CONFIG_DIR: '/cfg/other', ANTHROPIC_API_KEY: 'k' })
    await r.usage.get()
    const { env, cwd } = r.starts()[0]!
    expect(env.CLAUDE_CONFIG_DIR).toBe('/cfg/pi')
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(realpathSync(cwd)).toBe(realpathSync(tmpdir()))
  })

  it('does not guess a config folder', async () => {
    const r = rig()
    await r.usage.get()
    expect(r.starts()[0]!.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
  })

  it.each([
    ['null windows', { five_hour: null, seven_day: null }, EMPTY],
    ['missing windows', {}, EMPTY],
    [
      'invalid values',
      { five_hour: { utilization: '60' }, seven_day: { utilization: 32, resets_at: 'soon' } },
      { fiveHour: null, sevenDay: { pct: 32, resetsAt: null } },
    ],
    [
      'out of range',
      { five_hour: { utilization: 130, resets_at: null }, seven_day: { utilization: -1 } },
      { fiveHour: { pct: 100, resetsAt: null }, sevenDay: { pct: 0, resetsAt: null } },
    ],
  ])('validates %s', async (_name, rate_limits, expected) => {
    const r = rig()
    r.answer({ ...ANSWER, rate_limits })
    expect(await r.usage.get()).toEqual({ state: 'ok', ...expected })
  })
})

describe('claude usage: cache', () => {
  it('starts one process for parallel calls and keeps the answer for 5 minutes', async () => {
    const r = rig()
    const all = await Promise.all([r.usage.get(), r.usage.get(), r.usage.get()])
    expect(all.map((u) => u.state)).toEqual(['ok', 'ok', 'ok'])
    r.clock.t += 5 * MIN - 1
    await r.usage.get()
    expect(r.starts()).toHaveLength(1)
    r.clock.t += 1
    await r.usage.get()
    expect(r.starts()).toHaveLength(2)
  })

  it('waits 5, 10, 20, 40, 60, 60 minutes after failures, and 5 again after a success', async () => {
    const r = rig({ FAKE_CLAUDE_MODE: 'refuse' })
    await r.usage.get()
    let n = 1
    for (const wait of [5, 10, 20, 40, 60, 60]) {
      r.clock.t += wait * MIN - 1
      await r.usage.get()
      expect(r.starts()).toHaveLength(n)
      r.clock.t += 1
      if (n === 6) r.env.FAKE_CLAUDE_MODE = 'answer'
      await r.usage.get()
      expect(r.starts()).toHaveLength(++n)
    }
    r.env.FAKE_CLAUDE_MODE = 'refuse'
    for (const wait of [5, 5]) {
      r.clock.t += wait * MIN
      await r.usage.get()
      expect(r.starts()).toHaveLength(++n)
    }
  })

  it('keeps the last good value as stale, and drops it on none', async () => {
    const r = rig()
    await r.usage.get()
    r.clock.t += 5 * MIN
    r.env.FAKE_CLAUDE_MODE = 'refuse'
    expect(await r.usage.get()).toEqual({ state: 'stale', fiveHour: FIVE, sevenDay: SEVEN })
    r.clock.t += 5 * MIN
    r.env.FAKE_CLAUDE_MODE = 'answer'
    r.answer({ subscription_type: null, rate_limits_available: false, rate_limits: null })
    expect(await r.usage.get()).toEqual({ state: 'none', ...EMPTY })
    r.clock.t += 5 * MIN
    r.env.FAKE_CLAUDE_MODE = 'refuse'
    expect(await r.usage.get()).toEqual({ state: 'error', ...EMPTY })
  })
})

describe('claude usage: failures', () => {
  const ERROR = { state: 'error', ...EMPTY }

  it.each([
    ['refuse', 'refused'],
    ['garbage', 'without an answer'],
    ['exit', 'boom-stderr'],
  ])('%s: an error that is logged on the server only', async (mode, logged) => {
    const r = rig({ FAKE_CLAUDE_MODE: mode })
    expect(await r.usage.get()).toEqual(ERROR)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(errors.mock.calls[0]!.join(' ')).toContain(logged)
  })

  it('limits available but null', async () => {
    const r = rig()
    r.answer({ ...ANSWER, rate_limits: null })
    expect(await r.usage.get()).toEqual(ERROR)
  })

  it('missing command', async () => {
    const r = rig({ PI_CLAUDE_CODE_COMMAND: undefined, PATH: mkdtempSync(join(tmpdir(), 'piano-empty-')) })
    expect(await r.usage.get()).toEqual(ERROR)
    expect(errors.mock.calls[0]!.join(' ')).toContain('spawn claude ENOENT')
  })

  it('kills a process that does not answer', async () => {
    const r = rig({ FAKE_CLAUDE_MODE: 'hang' }, 1500)
    expect(await r.usage.get()).toEqual(ERROR)
    await vi.waitFor(() => expect(gone(r.starts()[0]!.pid)).toBe(true))
  })

  it('kills a process that answers but does not exit', async () => {
    const r = rig({ FAKE_CLAUDE_MODE: 'linger' }, 1500)
    expect((await r.usage.get()).state).toBe('ok')
    const { pid } = r.starts()[0]!
    expect(gone(pid)).toBe(false)
    await vi.waitFor(() => expect(gone(pid)).toBe(true), 4000)
    expect(errors).not.toHaveBeenCalled()
  })
})
