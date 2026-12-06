import { Context, Effect, Layer, Schema } from 'effect'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { AppConfig } from './Config'

export class DbError extends Schema.TaggedError<DbError>()('DbError', { message: Schema.String }) {}

/**
 * Our tables only. better-auth owns user/session/account/verification/passkey and
 * migrates itself in S2. user_id columns intentionally have NO foreign key: our
 * migrations run before better-auth creates `user`. Append new statements to the
 * end (all must be idempotent); never edit existing ones.
 */
export const MIGRATIONS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS model_access (
    user_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('api_key','claude_code')),
    provider TEXT,
    model_id TEXT,
    thinking_level TEXT,
    secret_enc BLOB,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS chat_user_updated ON chat (user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS agent_lease (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    holder TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  // Detected Claude plan (login mode). Not idempotent in SQL: migrate() ignores "duplicate column".
  `ALTER TABLE model_access ADD COLUMN plan TEXT`,
  `ALTER TABLE chat ADD COLUMN title_auto INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE chat ADD COLUMN run_started_at INTEGER`,
  `ALTER TABLE chat ADD COLUMN run_ended_at INTEGER`,
  `ALTER TABLE chat ADD COLUMN seen_at INTEGER`,
  `ALTER TABLE chat ADD COLUMN model_provider TEXT`,
  `ALTER TABLE chat ADD COLUMN model_id TEXT`,
  `ALTER TABLE chat ADD COLUMN thinking_level TEXT`,
]

export const openDb = (dataDir: string): DatabaseSync => {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dataDir, 'app.sqlite'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
  return db
}

export const migrate = (db: DatabaseSync): void => {
  for (const sql of MIGRATIONS) {
    try { db.exec(sql) } catch (e) { if (!/duplicate column/i.test(String(e))) throw e }
  }
}

export interface DbShape {
  /** The shared handle (better-auth uses it in S2). Don't close it. */
  readonly raw: DatabaseSync
  readonly all: <T = Record<string, unknown>>(sql: string, ...params: Array<SQLInputValue>) => Effect.Effect<Array<T>, DbError>
  readonly get: <T = Record<string, unknown>>(sql: string, ...params: Array<SQLInputValue>) => Effect.Effect<T | undefined, DbError>
  readonly run: (sql: string, ...params: Array<SQLInputValue>) => Effect.Effect<{ changes: number }, DbError>
}

export const makeDb = (raw: DatabaseSync): DbShape => {
  const lift = <A>(f: () => A) =>
    Effect.try({ try: f, catch: (e) => new DbError({ message: e instanceof Error ? e.message : 'database error' }) })
  return {
    raw,
    all: <T>(sql: string, ...p: Array<SQLInputValue>) => lift(() => raw.prepare(sql).all(...p) as Array<T>),
    get: <T>(sql: string, ...p: Array<SQLInputValue>) => lift(() => raw.prepare(sql).get(...p) as T | undefined),
    run: (sql, ...p) => lift(() => ({ changes: Number(raw.prepare(sql).run(...p).changes) })),
  }
}

export class Db extends Context.Service<Db, DbShape>()('piano/services/Db') {
  /** Opens, migrates (idempotent) and closes on runtime disposal. */
  static readonly layer = Layer.effect(
    Db,
    Effect.gen(function*() {
      const { dataDir } = yield* AppConfig
      const raw = yield* Effect.acquireRelease(
        Effect.try({
          try: () => {
            const db = openDb(dataDir)
            migrate(db)
            return db
          },
          catch: (e) => new DbError({ message: e instanceof Error ? e.message : 'cannot open database' }),
        }),
        (db) => Effect.sync(() => db.close()),
      )
      return Db.of(makeDb(raw))
    }),
  )
}
