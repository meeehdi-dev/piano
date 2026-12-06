import { Effect } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { AppConfig } from '../services/Config'
import { Herdr } from '../services/Herdr'

// `pi --version` boots node: cache it (the launcher follows `pi update`, so refresh every minute).
let cached: { bin: string; at: number; version: string } | undefined
const piVersion = (bin: string) =>
  Effect.promise(() => {
    if (cached && cached.bin === bin && Date.now() - cached.at < 60_000) return Promise.resolve(cached.version)
    return new Promise<string>((ok) =>
      execFile(bin, ['--version'], { timeout: 5000 }, (err, out, errOut) => {
        const version = err ? '' : (out || errOut).trim().split('\n').pop() ?? ''
        if (version) cached = { bin, at: Date.now(), version }
        ok(version)
      }))
  })

/** `PianoStatus` (shared type) plus `pi.found` (launcher exists) and `chatsCwd`. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(Effect.gen(function*() {
    const { piBin, chatsCwd } = yield* AppConfig
    const found = existsSync(piBin)
    const [version, herdr] = yield* Effect.all([found ? piVersion(piBin) : Effect.succeed(''), Herdr.use((h) => h.status())], { concurrency: 2 })
    return { pi: { version, found }, herdr, chatsCwd }
  }), event)
})
