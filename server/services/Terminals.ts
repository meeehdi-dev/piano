import { Context, Effect, Layer } from 'effect'
import { existsSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import type { IPty } from 'node-pty'
import type { TerminalEvent, TerminalInput } from '../../shared/types/chat'
import { spawnShell } from '../utils/pty'
import { BadRequest, Conflict } from './Errors'

type Pty = Pick<IPty, 'onData' | 'onExit' | 'write' | 'resize' | 'kill'>

export interface TerminalsDeps {
  spawn?: (cwd: string, cols: number, rows: number) => Pty
  /** Dead-folder check interval (default 15 s). */
  sweepMs?: number
}

/** Characters of output kept for a rejoin. */
const REPLAY = 256 * 1024
const MAX_INPUT = 1024 * 1024
const KILL_MS = 1000
const REDRAW_MS = 50
/** A non-zero exit this soon is a failed start; later it is just the last command's code. */
const EARLY_MS = 2000
/** DEC private modes a TUI sets once: cursor keys, mouse, alternate screen, bracketed paste. */
const MODES = new Set([1, 9, 47, 1000, 1002, 1003, 1005, 1006, 1015, 1016, 1047, 1049, 2004])

interface Session {
  /** Chat id, or the folder path of a folder shell (a chat id has no `/`). */
  key: string
  pty: Pty
  cwd: string
  cols: number
  rows: number
  output: string
  modes: Set<number>
  listeners: Set<(e: TerminalEvent) => void>
  startedAt: number
  /** Resolves once the process exited (or got SIGKILL). */
  gone: Promise<void>
  release: () => void
}

const dimension = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 1000

/** Query strings and JSON bodies both end up here. */
const parseSize = (cols: unknown, rows: unknown): Effect.Effect<{ cols: number; rows: number }, BadRequest> =>
  dimension(cols) && dimension(rows)
    ? Effect.succeed({ cols: cols as number, rows: rows as number })
    : Effect.fail(new BadRequest({ message: 'cols and rows must be integers from 1 to 1000' }))

/** Appends output, cutting the head at a line or escape boundary and remembering the modes set in it. */
const keep = (s: Session, data: string) => {
  s.output += data
  let cut = s.output.length - REPLAY
  if (cut <= 0) return
  // eslint-disable-next-line no-control-regex
  const boundary = s.output.slice(cut, cut + 4096).search(/[\x1b\n]/)
  if (boundary > 0) cut += boundary
  // eslint-disable-next-line no-control-regex
  for (const m of s.output.slice(0, cut).matchAll(/\x1bc|\x1b\[\?([\d;]+)([hl])/g)) {
    if (!m[1]) s.modes.clear()
    else
      for (const mode of m[1].split(';').map(Number))
        if (m[2] === 'l') s.modes.delete(mode)
        else if (MODES.has(mode)) s.modes.add(mode)
  }
  s.output = s.output.slice(cut)
}

const replayOf = (s: Session) => [...s.modes].map((m) => `\x1b[?${m}h`).join('') + s.output

const resize = (s: Session, cols: number, rows: number) => {
  try {
    s.pty.resize(cols, rows)
  } catch {
    // the process exited and its exit event is not here yet
  }
}

/** One login shell per key: a chat id or a folder path. */
export const makeTerminals = (d: TerminalsDeps = {}) => {
  const spawn = d.spawn ?? spawnShell
  const sessions = new Map<string, Session>()
  /** Every process not yet exited, including killed ones no chat points to. */
  const alive = new Set<Session>()

  const emit = (s: Session, e: TerminalEvent) => {
    for (const on of s.listeners) on(e)
  }

  /** Forgets the shell at once, then SIGHUP, and SIGKILL if it stays. */
  const kill = (id: string) => {
    const s = sessions.get(id)
    if (!s) return
    sessions.delete(id)
    emit(s, { type: 'exit' })
    s.listeners.clear()
    s.pty.kill('SIGHUP')
    const timer = setTimeout(() => {
      s.pty.kill('SIGKILL')
      s.release()
    }, KILL_MS)
    void s.gone.then(() => clearTimeout(timer))
  }

  /** Gives the running shell of `from` to `to`; open streams of `from` get `exit`. False: nothing moved. */
  const move = (from: string, to: string) => {
    const s = sessions.get(from)
    if (!s || sessions.has(to)) return false
    sessions.delete(from)
    emit(s, { type: 'exit' })
    s.listeners.clear()
    s.key = to
    sessions.set(to, s)
    return true
  }

  /** Folders that have a shell. */
  const folders = () => [...sessions.keys()].filter((k) => k.startsWith('/'))

  const start = (id: string, cwd: string, cols: number, rows: number): Session => {
    const pty = spawn(cwd, cols, rows)
    let release = () => {}
    const gone = new Promise<void>((resolve) => (release = resolve))
    const s: Session = {
      key: id,
      pty,
      cwd,
      cols,
      rows,
      output: '',
      modes: new Set(),
      listeners: new Set(),
      startedAt: Date.now(),
      gone,
      release: () => {
        alive.delete(s)
        release()
      },
    }
    sessions.set(id, s)
    alive.add(s)
    pty.onData((data) => {
      if (sessions.get(s.key) !== s) return
      keep(s, data)
      emit(s, { type: 'data', data })
    })
    pty.onExit(({ exitCode, signal }) => {
      s.release()
      if (sessions.get(s.key) !== s) return
      sessions.delete(s.key)
      const failed = (exitCode !== 0 || !!signal) && Date.now() - s.startedAt < EARLY_MS
      const last = failed ? stripVTControlCharacters(s.output).trim().slice(-500) : ''
      const how = signal ? `signal ${signal}` : `code ${exitCode}`
      emit(s, {
        type: 'exit',
        ...(failed ? { error: `The shell ended with ${how}${last ? `:\n${last}` : ''}` } : {}),
      })
      s.listeners.clear()
    })
    return s
  }

  /**
   * Sends `replay`, then `data` and one `exit` to `on`. A shell started here has an empty replay and all
   * its output (with fish's startup query) as `data`; old output only ever comes as `replay`.
   */
  const attach = (
    id: string,
    on: (e: TerminalEvent) => void,
    o: { cwd: string; cols: number; rows: number; start: boolean },
  ): (() => void) => {
    let s = sessions.get(id)
    const rejoin = !!s
    if (!s) {
      if (!o.start) {
        on({ type: 'exit' })
        return () => {}
      }
      try {
        if (!existsSync(o.cwd)) throw new Error('the folder is missing')
        s = start(id, o.cwd, o.cols, o.rows)
      } catch (e) {
        console.error('[piano] shell start failed:', e)
        on({ type: 'exit', error: `The shell could not start: ${e instanceof Error ? e.message : String(e)}` })
        return () => {}
      }
    }
    const session = s
    // Synchronous from the spawn to here: no output event can fall between.
    on({ type: 'replay', data: replayOf(session) })
    session.listeners.add(on)
    if (rejoin) {
      // A size change makes full-screen programs draw again.
      session.cols = o.cols
      session.rows = o.rows
      resize(session, o.cols, o.rows > 1 ? o.rows - 1 : o.rows + 1)
      setTimeout(() => resize(session, session.cols, session.rows), REDRAW_MS)
    }
    return () => void session.listeners.delete(on)
  }

  /** `{ data, cols, rows }` from the client: the last one to send sets the size. */
  const input = (id: string, body: unknown) =>
    Effect.gen(function* () {
      const b = (body ?? {}) as Partial<Record<keyof TerminalInput, unknown>>
      const data = b.data
      if (typeof data !== 'string' || Buffer.byteLength(data) > MAX_INPUT)
        return yield* new BadRequest({ message: 'data must be a string of at most 1 MiB' })
      const { cols, rows } = yield* parseSize(b.cols, b.rows)
      const s = sessions.get(id)
      if (!s) return yield* new Conflict({ message: 'No terminal is running' })
      s.cols = cols
      s.rows = rows
      resize(s, cols, rows)
      if (data) s.pty.write(data)
      return { ok: true as const }
    })

  const sweeper = setInterval(() => {
    for (const [id, s] of sessions) if (!existsSync(s.cwd)) kill(id)
  }, d.sweepMs ?? 15_000)
  sweeper.unref()

  /** Ends every shell; resolves when all exited or got SIGKILL. */
  const closeAll = async () => {
    for (const id of sessions.keys()) kill(id)
    await Promise.all([...alive].map((s) => s.gone))
  }

  const dispose = async () => {
    clearInterval(sweeper)
    await closeAll()
  }

  return { has: (id: string) => sessions.has(id), attach, input, parseSize, kill, move, folders, closeAll, dispose }
}

export class Terminals extends Context.Service<Terminals, ReturnType<typeof makeTerminals>>()(
  'piano/services/Terminals',
) {
  static readonly layer = Layer.effect(
    Terminals,
    Effect.acquireRelease(
      Effect.sync(() => Terminals.of(makeTerminals())),
      (t) => Effect.promise(t.dispose),
    ),
  )
}
