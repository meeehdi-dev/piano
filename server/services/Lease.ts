import { Effect, Schema, type Scope } from 'effect'
import { randomUUID } from 'node:crypto'
import type { DbError, DbShape } from './Db'

export class LeaseTimeout extends Schema.TaggedError<LeaseTimeout>()('LeaseTimeout', { message: Schema.String }) {}

export interface LeaseOptions {
  readonly ttlMs: number
  readonly renewMs: number
  /** Give up acquiring after this long. */
  readonly waitMs: number
  readonly pollMs: number
  /** Called when a renewal finds another holder (we were too slow). */
  readonly onLost?: () => void
}

export const DEFAULT_LEASE: LeaseOptions = { ttlMs: 15_000, renewMs: 5_000, waitMs: 30_000, pollMs: 500 }

/**
 * Takes the single `agent_lease` row (id=1), renews it while the scope is open and releases it on close.
 * Atomic: the upsert only wins when the row is expired or already ours.
 */
export const acquireLease = (db: DbShape, o: LeaseOptions): Effect.Effect<void, LeaseTimeout | DbError, Scope.Scope> =>
  Effect.gen(function*() {
    const holder = randomUUID()
    const take = Effect.suspend(() => {
      const now = Date.now()
      return db.run(
        `INSERT INTO agent_lease (id, holder, expires_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
         WHERE agent_lease.expires_at <= ? OR agent_lease.holder = excluded.holder`,
        holder, now + o.ttlMs, now,
      ).pipe(Effect.map((r) => r.changes > 0))
    })
    const deadline = Date.now() + o.waitMs
    const acquire: Effect.Effect<void, LeaseTimeout | DbError> = Effect.gen(function*() {
      while (!(yield* take)) {
        if (Date.now() >= deadline) return yield* new LeaseTimeout({ message: 'Another piano instance holds the agent lease' })
        yield* Effect.sleep(o.pollMs)
      }
    })
    yield* Effect.acquireRelease(
      acquire,
      () => db.run('DELETE FROM agent_lease WHERE holder = ?', holder).pipe(Effect.ignore),
    )
    const renew = db.run('UPDATE agent_lease SET expires_at = ? WHERE holder = ?', Date.now() + o.ttlMs, holder).pipe(
      Effect.tap((r) => (r.changes === 0 ? Effect.sync(() => o.onLost?.()) : Effect.void)),
      Effect.ignore,
    )
    yield* Effect.forkScoped(Effect.forever(Effect.sleep(o.renewMs).pipe(Effect.andThen(Effect.suspend(() => renew)))))
  })
