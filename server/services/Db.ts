import { Context, Effect, Layer, Schema } from 'effect'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { AppConfig } from './Config'

export class DbError extends Schema.TaggedError<DbError>()('DbError', { message: Schema.String }) {}

/** Schema. Append new statements; never edit existing ones. */
const MIGRATIONS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER,
    updated_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS project_repo (
    project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    position INTEGER,
    PRIMARY KEY (project_id, path)
  )`,
  `CREATE TABLE IF NOT EXISTS session_seen (
    session_id TEXT PRIMARY KEY,
    seen_at INTEGER NOT NULL
  )`,
  `ALTER TABLE project ADD COLUMN icon TEXT`,
  `CREATE TABLE IF NOT EXISTS chat_icon (session_id TEXT PRIMARY KEY, icon TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS repo_worktree (repo TEXT NOT NULL, path TEXT NOT NULL, branch TEXT NOT NULL, PRIMARY KEY (repo, path))`,
  `CREATE TABLE IF NOT EXISTS chat_active (session_id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS agent (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    cwd TEXT NOT NULL UNIQUE,
    created_at INTEGER,
    updated_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS general_agent (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT, icon TEXT)`,
  `CREATE TABLE IF NOT EXISTS usage (feature TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (feature, day))`,
  `ALTER TABLE usage ADD COLUMN last_at INTEGER`,
  `ALTER TABLE agent ADD COLUMN position INTEGER`,
  `ALTER TABLE project ADD COLUMN position INTEGER`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  // A project = one canonical folder under $HOME; git = git top-level, set at add time, upgraded on read after `git init`. The old project, project_repo and agent tables are dropped below.
  `CREATE TABLE IF NOT EXISTS project_folder (path TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, position INTEGER, git INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS agent_order (name TEXT PRIMARY KEY, position INTEGER NOT NULL)`,
  `DROP TABLE IF EXISTS usage`,
  // project_repo first: it references project.
  `DROP TABLE IF EXISTS project_repo`,
  `DROP TABLE IF EXISTS project`,
  `DROP TABLE IF EXISTS agent`,
  `DROP TABLE IF EXISTS general_agent`,
  `DROP TABLE IF EXISTS meta`,
]

const openDb = (dataDir: string): DatabaseSync => {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  chmodSync(dataDir, 0o700)
  const db = new DatabaseSync(join(dataDir, 'piano.sqlite'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
  return db
}

export const migrate = (db: DatabaseSync): void => {
  for (const sql of MIGRATIONS) {
    try {
      db.exec(sql)
    } catch (e) {
      if (!/duplicate column/i.test(String(e))) throw e
    }
  }
}

export interface DbShape {
  /** The shared handle. Don't close it. */
  readonly raw: DatabaseSync
  readonly all: <T = Record<string, unknown>>(
    sql: string,
    ...params: Array<SQLInputValue>
  ) => Effect.Effect<Array<T>, DbError>
  readonly get: <T = Record<string, unknown>>(
    sql: string,
    ...params: Array<SQLInputValue>
  ) => Effect.Effect<T | undefined, DbError>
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
    Effect.gen(function* () {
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
