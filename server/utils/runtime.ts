import { Cause, Effect, Layer, ManagedRuntime, Option } from 'effect'
import type { H3Event } from 'h3'
import { AppConfig } from '../services/Config'
import { Crypto } from '../services/Crypto'
import { Db } from '../services/Db'
import { Agent } from '../services/Agent'
import { ClaudeLogin } from '../services/ClaudeLogin'
import { ClaudeProvider } from '../services/ClaudeProvider'
import { ModelAccess } from '../services/ModelAccess'

/**
 * THE one place to add layers. Build bottom-up; each tier is provided by the one below:
 *   Core     = infrastructure (Config → Db, Crypto)
 *   Services = things that need Core (ModelAccess.layer, Agent.layer …)
 * To add a service: put its layer in `Services`' mergeAll. If it depends on another
 * service in the same tier, move it to a new tier above (`Layer.provideMerge(prev)`).
 */
const Core = Layer.mergeAll(Db.layer, Crypto.layer).pipe(Layer.provideMerge(AppConfig.layer))
const Models = Layer.mergeAll(ModelAccess.layer, ClaudeProvider.layer, ClaudeLogin.layer).pipe(Layer.provideMerge(Core))
const Services = Layer.mergeAll(Agent.layer).pipe(Layer.provideMerge(Models))

export const AppLayer = Services
export type AppServices = Layer.Success<typeof AppLayer>

const g = globalThis as { __pianoRuntime?: ManagedRuntime.ManagedRuntime<AppServices, unknown> }

/** Lazily built, kept on globalThis so dev HMR reuses it (and the single SQLite handle). */
export const getRuntime = () => (g.__pianoRuntime ??= ManagedRuntime.make(AppLayer))

export const disposeRuntime = async () => {
  const rt = g.__pianoRuntime
  g.__pianoRuntime = undefined
  await rt?.dispose()
}

const STATUS: Record<string, number> = { NotFound: 404, BadRequest: 400 }

/** Typed errors → HTTP. Only NotFound/BadRequest messages reach the client. */
export const toHttpError = (cause: Cause.Cause<unknown>, where = '') => {
  // Routes may throw h3 errors inside Effect.sync (a defect): pass them through untouched.
  const thrown = Cause.squash(cause) as { constructor?: { __h3_error__?: boolean } } | undefined
  if (thrown?.constructor?.__h3_error__ === true) return thrown
  const err = Option.getOrUndefined(Cause.findErrorOption(cause)) as { _tag?: string; message?: string } | undefined
  const statusCode = (err?._tag && STATUS[err._tag]) || 500
  if (statusCode === 500) console.error(`[piano] ${where} ${Cause.pretty(cause)}`)
  return createError({
    statusCode,
    statusMessage: undefined,
    message: statusCode === 500 ? 'Internal Server Error' : (err?.message ?? 'Error'),
  })
}

/** Run an Effect from an h3 handler. `event` is only used to label server-side error logs. */
export const run = async <A, E>(effect: Effect.Effect<A, E, AppServices>, event?: H3Event): Promise<A> => {
  const exit = await getRuntime().runPromiseExit(effect)
  if (exit._tag === 'Success') return exit.value
  throw toHttpError(exit.cause, event ? `${event.method} ${event.path}` : '')
}
