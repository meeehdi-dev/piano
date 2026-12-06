import { Cause, Effect, Layer, ManagedRuntime, Option } from 'effect'
import type { H3Event } from 'h3'
import { AppConfig } from '../services/Config'
import { Chats } from '../services/Chats'
import { Db } from '../services/Db'
import { Herdr } from '../services/Herdr'
import { Pi } from '../services/Pi'
import { Projects } from '../services/Projects'
import { Sessions } from '../services/Sessions'
import { Trust } from '../services/Trust'

/**
 * THE one place to add layers. Build bottom-up; each tier is provided by the one below.
 * Core = Config → Db; Base = Sessions, Trust, Herdr (need Config at most); Mid = Pi (Trust), Projects (Db, Herdr); Top = Chats (all of the above).
 */
const Core = Db.layer.pipe(Layer.provideMerge(AppConfig.layer))
const Base = Layer.mergeAll(Sessions.layer, Trust.layer, Herdr.layer).pipe(Layer.provideMerge(Core))
const Mid = Layer.mergeAll(Pi.layer, Projects.layer).pipe(Layer.provideMerge(Base))
const Top = Chats.layer.pipe(Layer.provideMerge(Mid))

export const AppLayer = Top
export type AppServices = Layer.Success<typeof AppLayer>

const g = globalThis as { __pianoRuntime?: ManagedRuntime.ManagedRuntime<AppServices, unknown> }

/** Lazily built, kept on globalThis so dev HMR reuses it (and the single SQLite handle). */
export const getRuntime = () => (g.__pianoRuntime ??= ManagedRuntime.make(AppLayer))

export const disposeRuntime = async () => {
  const rt = g.__pianoRuntime
  g.__pianoRuntime = undefined
  await rt?.dispose()
}

// Messages of these reach the client (herdr ones are our own short strings; TrustRequired is the `trust_required` code).
const STATUS: Record<string, number> = { NotFound: 404, BadRequest: 400, TrustRequired: 409, Conflict: 409, PiError: 502, HerdrOffline: 503, HerdrError: 502 }

/** Typed errors → HTTP. Only the `STATUS` errors' messages reach the client. */
export const toHttpError = (cause: Cause.Cause<unknown>, where = '') => {
  // Routes may throw h3 errors inside Effect.sync (a defect): pass them through untouched.
  const thrown = Cause.squash(cause) as { constructor?: { __h3_error__?: boolean } } | undefined
  if (thrown?.constructor?.__h3_error__ === true) return thrown
  const err = Option.getOrUndefined(Cause.findErrorOption(cause)) as { _tag?: string; message?: string; cwd?: string } | undefined
  const statusCode = (err?._tag && STATUS[err._tag]) || 500
  if (statusCode === 500) console.error(`[piano] ${where} ${Cause.pretty(cause)}`)
  return createError({
    statusCode,
    statusMessage: undefined,
    message: statusCode === 500 ? 'Internal Server Error' : (err?.message ?? 'Error'),
    // 409 trust_required: the UI shows pi's trust dialog for `data.cwd`, then retries.
    ...(err?._tag === 'TrustRequired' ? { data: { code: 'trust_required', cwd: err.cwd } } : {}),
  })
}

/** Run an Effect from an h3 handler. `event` is only used to label server-side error logs. */
export const run = async <A, E>(effect: Effect.Effect<A, E, AppServices>, event?: H3Event): Promise<A> => {
  const exit = await getRuntime().runPromiseExit(effect)
  if (exit._tag === 'Success') return exit.value
  throw toHttpError(exit.cause, event ? `${event.method} ${event.path}` : '')
}
