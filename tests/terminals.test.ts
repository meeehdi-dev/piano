import { Effect } from 'effect'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalEvent } from '../shared/types/chat'
import { makeTerminals, type TerminalsDeps } from '../server/services/Terminals'

/** Like node-pty's IPty: events come later, `resize` throws after the exit, `kill` only sends the signal. */
const fakePty = (cwd: string, cols: number, rows: number) => {
  let data: (d: string) => void = () => {}
  let exit: (e: { exitCode: number; signal?: number }) => void = () => {}
  const p = {
    cwd,
    spawned: [cols, rows],
    sizes: [] as number[][],
    written: [] as string[],
    signals: [] as string[],
    exited: false,
    onData: (f: (d: string) => void) => ((data = f), { dispose() {} }),
    onExit: (f: typeof exit) => ((exit = f), { dispose() {} }),
    write: (d: string | Buffer) => void p.written.push(String(d)),
    resize: (c: number, r: number) => {
      if (p.exited) throw new Error('ioctl failed, EBADF')
      p.sizes.push([c, r])
    },
    kill: (s = 'SIGHUP') => void p.signals.push(s),
    out: (d: string) => data(d),
    end: (exitCode: number, signal = 0) => ((p.exited = true), exit({ exitCode, signal })),
  }
  return p
}

const made: ReturnType<typeof makeTerminals>[] = []
const rig = (deps: TerminalsDeps = {}) => {
  const ptys: ReturnType<typeof fakePty>[] = []
  const t = makeTerminals({
    spawn: (cwd, cols, rows) => {
      const p = fakePty(cwd, cols, rows)
      ptys.push(p)
      return p
    },
    ...deps,
  })
  made.push(t)
  const join = (id: string, o: { cwd?: string; cols?: number; rows?: number; start?: boolean } = {}) => {
    const got: TerminalEvent[] = []
    const detach = t.attach(id, (e) => got.push(e), { cwd: tmpdir(), cols: 80, rows: 24, start: true, ...o })
    return { got, detach }
  }
  const input = (id: string, body: unknown) => Effect.runPromise(t.input(id, body))
  const fails = (id: string, body: unknown) => Effect.runPromise(Effect.flip(t.input(id, body))) as Promise<any>
  return { t, ptys, join, input, fails }
}
const replay = (got: TerminalEvent[]) => (got[0] as { data: string }).data

afterEach(() => {
  vi.useRealTimers()
  for (const t of made.splice(0)) {
    // fakes never exit by themselves: let the SIGKILL timer settle them
    void t.dispose()
  }
})

describe('Terminals', () => {
  it('a new shell has an empty replay and gets its startup query as data; a rejoin gets it as replay only', () => {
    const r = rig()
    const a = r.join('a')
    r.ptys[0]!.out('\x1b[0c')
    expect(a.got).toEqual([
      { type: 'replay', data: '' },
      { type: 'data', data: '\x1b[0c' },
    ])
    const b = r.join('a', { start: false })
    expect(b.got).toEqual([{ type: 'replay', data: '\x1b[0c' }])
    r.ptys[0]!.out('x')
    expect(b.got.at(-1)).toEqual({ type: 'data', data: 'x' })
    b.detach()
    r.ptys[0]!.out('y')
    expect(b.got).toHaveLength(2)
    expect(a.got.at(-1)).toEqual({ type: 'data', data: 'y' })
  })

  it('two chats in one folder get two shells', async () => {
    const r = rig()
    const a = r.join('a')
    const b = r.join('b')
    expect(r.ptys.map((p) => p.cwd)).toEqual([tmpdir(), tmpdir()])
    await r.input('b', { data: 'ls\r', cols: 80, rows: 24 })
    expect(r.ptys.map((p) => p.written)).toEqual([[], ['ls\r']])
    r.ptys[0]!.out('only a')
    expect(a.got).toHaveLength(2)
    expect(b.got).toHaveLength(1)
  })

  it('does not start a shell without start', () => {
    const r = rig()
    expect(r.join('a', { start: false }).got).toEqual([{ type: 'exit' }])
    expect(r.ptys).toEqual([])
    expect(r.t.has('a')).toBe(false)
  })

  it('keeps the last 256 KB and the terminal modes set before them', () => {
    const r = rig()
    r.join('a')
    // alternate screen + mouse + paste on, paste off again, an unrelated mode
    r.ptys[0]!.out('\x1b[?1049h\x1b[?1002;1006h\x1b[?2004h\x1b[?2004l\x1b[?25lold\n')
    r.ptys[0]!.out('x'.repeat(100) + '\n' + 'y'.repeat(256 * 1024))
    const data = replay(r.join('a').got)
    expect(data).toBe('\x1b[?1049h\x1b[?1002h\x1b[?1006h' + data.slice(-256 * 1024))
    expect(data).not.toContain('old')
    expect(data.endsWith('y')).toBe(true)
  })

  it('cuts the replay at an escape, never inside one', () => {
    const r = rig()
    r.join('a')
    r.ptys[0]!.out('ab\x1b[31m' + 'z'.repeat(10) + '\x1b[0m' + 'q'.repeat(256 * 1024 - 8))
    // the limit falls inside the z run: the head goes up to the next escape
    expect(replay(r.join('a').got)).toBe('\x1b[0m' + 'q'.repeat(256 * 1024 - 8))
  })

  it('the last client to send sets the size, then the data is written', async () => {
    const r = rig()
    r.join('a', { cols: 100, rows: 30 })
    expect(r.ptys[0]!.spawned).toEqual([100, 30])
    await r.input('a', { data: 'a', cols: 40, rows: 10 })
    await r.input('a', { data: '', cols: 120, rows: 50 })
    expect(r.ptys[0]!.sizes).toEqual([
      [40, 10],
      [120, 50],
    ])
    expect(r.ptys[0]!.written).toEqual(['a'])
  })

  it('a rejoin sets one row less, then the correct size', () => {
    vi.useFakeTimers()
    const r = rig()
    r.join('a')
    expect(r.ptys[0]!.sizes).toEqual([])
    r.join('a', { cols: 90, rows: 20 })
    expect(r.ptys[0]!.sizes).toEqual([[90, 19]])
    vi.advanceTimersByTime(50)
    expect(r.ptys[0]!.sizes).toEqual([
      [90, 19],
      [90, 20],
    ])
  })

  it('refuses bad input (400) and input with no shell (409)', async () => {
    const r = rig()
    expect((await r.fails('a', { data: 'x', cols: 80, rows: 24 }))._tag).toBe('Conflict')
    r.join('a')
    for (const body of [
      null,
      { cols: 80, rows: 24 },
      { data: 'x'.repeat(1024 * 1024 + 1), cols: 80, rows: 24 },
      { data: 'x', cols: 0, rows: 24 },
      { data: 'x', cols: 80, rows: 1.5 },
      { data: 'x', cols: '80', rows: 24 },
      { data: 'x', cols: 80, rows: 1001 },
    ])
      expect((await r.fails('a', body))._tag).toBe('BadRequest')
    expect(r.ptys[0]!.written).toEqual([])
    expect(await r.input('a', { data: 'x'.repeat(1024 * 1024), cols: 80, rows: 24 })).toEqual({ ok: true })
  })

  it('a normal exit, and a late error code, end without an error', () => {
    vi.useFakeTimers()
    const r = rig()
    const a = r.join('a')
    r.ptys[0]!.end(0)
    expect(a.got.at(-1)).toEqual({ type: 'exit' })
    expect(r.t.has('a')).toBe(false)
    const b = r.join('a')
    vi.advanceTimersByTime(2000)
    r.ptys[1]!.end(127)
    expect(b.got.at(-1)).toEqual({ type: 'exit' })
  })

  it('an early error shows the last output', () => {
    const r = rig()
    const a = r.join('a')
    r.ptys[0]!.out('\x1b[31mbad config\x1b[0m\r\n')
    r.ptys[0]!.end(1)
    expect(a.got.at(-1)).toEqual({ type: 'exit', error: 'The shell ended with code 1:\nbad config' })
  })

  it('a failed start and a missing folder report an error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = rig({
      spawn: () => {
        throw new Error('posix_spawnp failed.')
      },
    })
    expect(r.join('a').got).toEqual([{ type: 'exit', error: 'The shell could not start: posix_spawnp failed.' }])
    expect(r.join('a', { cwd: '/nonexistent-piano' }).got).toEqual([
      { type: 'exit', error: 'The shell could not start: the folder is missing' },
    ])
    expect(r.t.has('a')).toBe(false)
    vi.restoreAllMocks()
  })

  it('kill sends SIGHUP, then SIGKILL after 1 s to a shell that stays', async () => {
    vi.useFakeTimers()
    const r = rig()
    const a = r.join('a')
    r.join('b')
    r.t.kill('a')
    r.t.kill('b')
    expect(a.got.at(-1)).toEqual({ type: 'exit' })
    expect(r.t.has('a')).toBe(false)
    r.ptys[1]!.end(0, 1) // b obeys SIGHUP
    await vi.advanceTimersByTimeAsync(999)
    expect(r.ptys[0]!.signals).toEqual(['SIGHUP'])
    await vi.advanceTimersByTimeAsync(1)
    expect(r.ptys[0]!.signals).toEqual(['SIGHUP', 'SIGKILL'])
    expect(r.ptys[1]!.signals).toEqual(['SIGHUP'])
  })

  it('late events of a killed shell do not touch the next one', () => {
    const r = rig()
    r.join('a')
    r.t.kill('a')
    const b = r.join('a')
    r.ptys[0]!.out('stale')
    r.ptys[0]!.end(1)
    expect(b.got).toEqual([{ type: 'replay', data: '' }])
    expect(r.t.has('a')).toBe(true)
  })

  it('ends the shell of a deleted folder', () => {
    vi.useFakeTimers()
    const dir = mkdtempSync(join(tmpdir(), 'piano-term-'))
    const r = rig()
    const a = r.join('a', { cwd: dir })
    r.join('b')
    rmSync(dir, { recursive: true })
    vi.advanceTimersByTime(15_000)
    expect(a.got.at(-1)).toEqual({ type: 'exit' })
    expect([r.t.has('a'), r.t.has('b')]).toEqual([false, true])
  })

  it('move: output, input and exit use the new key, the old one is free, no signal', async () => {
    const r = rig()
    const open = r.join('/f')
    r.join('b')
    expect(r.t.folders()).toEqual(['/f'])
    expect(r.t.move('/f', 'b')).toBe(false)
    expect(r.t.move('/none', 'c')).toBe(false)
    expect(r.t.move('/f', 'c')).toBe(true)
    expect(open.got).toEqual([{ type: 'replay', data: '' }, { type: 'exit' }])
    expect(r.ptys[0]!.signals).toEqual([])
    expect([r.t.has('/f'), r.t.has('c'), r.t.folders()]).toEqual([false, true, []])

    const chat = r.join('c', { start: false })
    r.ptys[0]!.out('x')
    expect(chat.got.at(-1)).toEqual({ type: 'data', data: 'x' })
    expect(open.got).toHaveLength(2)
    await r.input('c', { data: 'ls', cols: 80, rows: 24 })
    expect(r.ptys[0]!.written).toEqual(['ls'])

    r.join('/f')
    expect(r.ptys).toHaveLength(3)
    r.ptys[0]!.end(0)
    expect(chat.got.at(-1)).toEqual({ type: 'exit' })
    expect([r.t.has('c'), r.t.has('/f')]).toEqual([false, true])
  })

  it('cleanup waits for every shell, also killed ones', async () => {
    vi.useFakeTimers()
    const r = rig()
    r.join('a')
    r.join('b')
    r.t.kill('a')
    let done = false
    const closing = r.t.dispose().then(() => (done = true))
    expect(r.ptys.map((p) => p.signals)).toEqual([['SIGHUP'], ['SIGHUP']])
    r.ptys[1]!.end(0, 1)
    await vi.advanceTimersByTimeAsync(999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await closing
    expect(r.ptys[0]!.signals).toEqual(['SIGHUP', 'SIGKILL'])
  })
})
