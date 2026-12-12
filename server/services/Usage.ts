import { Context, Effect, Layer } from 'effect'
import { windowStart } from '../../shared/utils/features'
import { Db } from './Db'

export interface UsageCount {
  d7: number
  d30: number
  all: number
  lastDay: string
  lastAt: number | null
}

/** Local YYYY-MM-DD. */
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const makeUsage = (db: Context.Service.Shape<typeof Db>) => ({
  bump: (feature: string, now = new Date()) =>
    db
      .run(
        'INSERT INTO usage (feature, day, count, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(feature, day) DO UPDATE SET count = count + 1, last_at = excluded.last_at',
        feature,
        localDay(now),
        now.getTime(),
      )
      .pipe(Effect.asVoid),
  /** Windows are the last 7/30 local days including today. */
  counts: (now = new Date()) => {
    const since = (n: number) => localDay(windowStart(now, n))
    return db
      .all<{ feature: string } & UsageCount>(
        `SELECT feature,
         COALESCE(SUM(CASE WHEN day >= ? THEN count END), 0) AS d7,
         COALESCE(SUM(CASE WHEN day >= ? THEN count END), 0) AS d30,
         SUM(count) AS "all", MAX(day) AS lastDay, MAX(last_at) AS lastAt
       FROM usage GROUP BY feature`,
        since(7),
        since(30),
      )
      .pipe(Effect.map((rows) => Object.fromEntries(rows.map(({ feature, ...c }) => [feature, c as UsageCount]))))
  },
})

export class Usage extends Context.Service<Usage, ReturnType<typeof makeUsage>>()('piano/services/Usage') {
  static readonly layer = Layer.effect(
    Usage,
    Effect.gen(function* () {
      return Usage.of(makeUsage(yield* Db))
    }),
  )
}
