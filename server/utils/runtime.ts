import { Cause, Effect, Layer, ManagedRuntime, Option } from 'effect'
import type { H3Event } from 'h3'
import { AppConfig } from '../services/Config'
import { Agents } from '../services/Agents'
import { Chats } from '../services/Chats'
import { Db } from '../services/Db'
import { Pi } from '../services/Pi'
import { PiConfig } from '../services/PiConfig'
import { Prune } from '../services/Prune'
import { Projects } from '../services/Projects'
import { Sessions } from '../services/Sessions'
import { Terminals } from '../services/Terminals'
import { Trust } from '../services/Trust'
import { Usage } from '../services/Usage'

/**
 * THE one place to add layers. Build bottom-up; each tier is provided by the one below.
 * Core = Config → Db; Base = Sessions, Terminals, Trust, Usage (need Config at most); Projects (Db); Agents (Db, PiConfig, Projects); Pi (Trust, Projects, Agents); Top = Chats.
 */
const Core = Db.layer.pipe(Layer.provideMerge(AppConfig.layer))
const Base = Layer.mergeAll(Sessions.layer, Terminals.layer, Trust.layer, PiConfig.layer, Usage.layer).pipe(
  Layer.provideMerge(Core),
)
const Proj = Projects.layer.pipe(Layer.provideMerge(Base))
const Agent = Agents.layer.pipe(Layer.provideMerge(Proj))
const Mid = Pi.layer.pipe(Layer.provideMerge(Agent))
const Top = Chats.layer.pipe(Layer.provideMerge(Mid))

// Prune only runs its daily timer (started on build, stopped on disposal).
const AppLayer = Prune.layer.pipe(Layer.provideMerge(Top))
export type AppServices = Layer.Success<typeof AppLayer>

const g = globalThis as { __pianoRuntime?: ManagedRuntime.ManagedRuntime<AppServices, unknown> }

/** Lazily built, kept on globalThis within one worker. Dev: Nitro starts a fresh worker on every server/shared edit (nothing survives), so pooled pi processes live in the detached pi host (see Pi.layer). */
export const getRuntime = () => (g.__pianoRuntime ??= ManagedRuntime.make(AppLayer))

export const disposeRuntime = async () => {
  const rt = g.__pianoRuntime
  g.__pianoRuntime = undefined
  await rt?.dispose()
}

// Messages of these reach the client (our own short strings; TrustRequired is the `trust_required` code).
const STATUS: Record<string, number> = {
  NotFound: 404,
  BadRequest: 400,
  TrustRequired: 409,
  Conflict: 409,
  PiError: 502,
}

/** Typed errors → HTTP. Only the `STATUS` errors' messages reach the client. */
const toHttpError = (cause: Cause.Cause<unknown>, where = '') => {
  // Routes may throw h3 errors inside Effect.sync (a defect): pass them through untouched.
  const thrown = Cause.squash(cause) as { constructor?: { __h3_error__?: boolean } } | undefined
  if (thrown?.constructor?.__h3_error__ === true) return thrown
  const err = Option.getOrUndefined(Cause.findErrorOption(cause)) as
    | { _tag?: string; message?: string; cwd?: string }
    | undefined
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
