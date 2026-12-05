import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api'
import { getMigrations } from 'better-auth/db/migration'
import { Effect, Option, Redacted } from 'effect'
import { AppConfig } from '../services/Config'
import { Db } from '../services/Db'
import { canRegisterPasskey, GRANT_COOKIE, makeSetupGate, type SetupGate } from '../services/SetupGate'
import { getRuntime } from './runtime'


export const OWNER_EMAIL = 'owner@piano.invalid'
/** Seconds a session counts as "fresh" (passkey management needs it). */
export const FRESH_AGE = 60 * 60 * 24

const REGISTRATION_PATHS = ['/passkey/generate-register-options', '/passkey/verify-registration']

const build = async () => {
  const { cfg, db } = await getRuntime().runPromise(
    Effect.gen(function*() {
      return { cfg: yield* AppConfig, db: yield* Db }
    }),
  )
  const url = new URL(cfg.authUrl)
  const secure = url.protocol === 'https:'
  const secret = Redacted.value(cfg.authSecret)
  const ownerExists = () => db.raw.prepare('SELECT 1 FROM passkey LIMIT 1').get() !== undefined
  // Assigned after migrations (ownerExists reads the passkey table); handlers only run later.
  let gate!: SetupGate
  const cookieOpts = { httpOnly: true, sameSite: 'strict', secure, path: '/api' } as const
  const grantOf = (ctx: { getCookie: (n: string) => string | null | undefined }) => ctx.getCookie(GRANT_COOKIE)

  const options = {
    appName: 'piano',
    baseURL: cfg.authUrl,
    secret,
    database: db.raw,
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24, freshAge: FRESH_AGE },
    rateLimit: { enabled: true, window: 60, max: 100, storage: 'memory' as const },
    advanced: {
      useSecureCookies: secure,
      // Only the Cloudflare header is trusted in production; dev (no proxy) may use x-forwarded-for.
      ipAddress: { ipAddressHeaders: import.meta.dev ? ['cf-connecting-ip', 'x-forwarded-for'] : ['cf-connecting-ip'] },
    },
    plugins: [
      passkey({
        rpID: url.hostname,
        rpName: 'piano',
        origin: cfg.authUrl,
        registration: {
          requireSession: false,
          resolveUser: async ({ ctx }) => {
            if (!gate.check(grantOf(ctx))) throw new APIError('FORBIDDEN', { message: 'Setup code required' })
            const found = await ctx.context.internalAdapter.findUserByEmail(OWNER_EMAIL)
            const user = found?.user ?? await ctx.context.internalAdapter.createUser({ email: OWNER_EMAIL, name: 'Owner', emailVerified: true }, { method: 'passkey' })
            return { id: user.id, name: OWNER_EMAIL, displayName: 'Owner' }
          },
        },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const isReg = REGISTRATION_PATHS.includes(ctx.path)
        const isDelete = ctx.path === '/passkey/delete-passkey'
        if (!isReg && ctx.path !== '/passkey/update-passkey' && !isDelete) return
        const session = await getSessionFromCtx(ctx)
        const allowed = canRegisterPasskey({
          grantValid: isReg && gate.check(grantOf(ctx)),
          sessionCreatedAt: session?.session.createdAt,
          freshAgeSec: FRESH_AGE,
          now: Date.now(),
        })
        if (!allowed) throw new APIError('FORBIDDEN', { message: 'Confirm with your passkey first' })
        if (isDelete && session) {
          // The last passkey can never be deleted (would lock the owner out).
          const mine = await ctx.context.adapter.findMany({ model: 'passkey', where: [{ field: 'userId', value: session.user.id }], limit: 2 })
          if (mine.length < 2) throw new APIError('BAD_REQUEST', { message: 'You cannot delete your last passkey' })
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const r = ctx.context.returned
        if (ctx.path !== '/passkey/verify-registration' || !r || isAPIError(r) || r instanceof Error || (r instanceof Response && !r.ok)) return
        gate.consume(grantOf(ctx))
        ctx.setCookie(GRANT_COOKIE, '', { ...cookieOpts, maxAge: 0 })
      }),
    },
  }

  // Our own migration run (better-auth tables + passkey), on the shared handle.
  await (await getMigrations(options)).runMigrations()
  gate = makeSetupGate({ envToken: Option.map(cfg.setupToken, Redacted.value).pipe(Option.getOrUndefined), secret, ownerExists })
  return { auth: betterAuth(options), get gate() { return gate }, ownerExists, db, cookieOpts, secure }
}

type Kit = Awaited<ReturnType<typeof build>>
const g = globalThis as { __pianoAuth?: Promise<Kit> }

/** Lazily built once (kept on globalThis for dev HMR). Boot calls it to fail fast. */
export const getAuthKit = (): Promise<Kit> => {
  g.__pianoAuth ??= build().catch((e) => {
    g.__pianoAuth = undefined
    throw e
  })
  return g.__pianoAuth
}
