import { DatabaseSync } from 'node:sqlite'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { makeDb, migrate } from '../server/services/Db'
import { makeUsage } from '../server/services/Usage'

const setup = () => {
  const raw = new DatabaseSync(':memory:')
  migrate(raw)
  return { raw, u: makeUsage(makeDb(raw)) }
}
const day = (s: string) => new Date(`${s}T12:00:00`)

describe('usage', () => {
  it('migrates twice', () => {
    const { raw } = setup()
    expect(() => migrate(raw)).not.toThrow()
  })
  it('bump x3 on one day is one row of 3', async () => {
    const { raw, u } = setup()
    for (let i = 0; i < 3; i++) await Effect.runPromise(u.bump('chat.send', day('2026-12-09')))
    expect(raw.prepare('SELECT * FROM usage').all()).toEqual([
      { feature: 'chat.send', day: '2026-12-09', count: 3, last_at: day('2026-12-09').getTime() },
    ])
  })
  it('7d/30d/all windows', async () => {
    const { u } = setup()
    for (const d of ['2026-12-09', '2026-12-03', '2026-12-02', '2026-11-10', '2026-11-09'])
      await Effect.runPromise(u.bump('a', day(d)))
    const c = await Effect.runPromise(u.counts(day('2026-12-09')))
    expect(c.a).toEqual({ d7: 2, d30: 4, all: 5, lastDay: '2026-12-09', lastAt: day('2026-12-09').getTime() })
  })
})
