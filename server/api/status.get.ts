import { Effect } from 'effect'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { AppConfig } from '../services/Config'
import { Chats } from '../services/Chats'

// `pi --version` boots node: cache it (the launcher follows `pi update`, so refresh every minute).
let cached: { bin: string; at: number; version: string } | undefined
const piVersion = (bin: string) =>
  Effect.promise(() => {
    if (cached && cached.bin === bin && Date.now() - cached.at < 60_000) return Promise.resolve(cached.version)
    return new Promise<string>((ok) =>
      execFile(bin, ['--version'], { timeout: 5000 }, (err, out, errOut) => {
        const version = err ? '' : ((out || errOut).trim().split('\n').pop() ?? '')
        if (version) cached = { bin, at: Date.now(), version }
        ok(version)
      }),
    )
  })

/** `PianoStatus` (shared type) plus `pi.found` (launcher exists) and `chatsCwd`. */
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Effect.gen(function* () {
      const { piBin, chatsCwd } = yield* AppConfig
      const found = existsSync(piBin)
      const version = found ? yield* piVersion(piBin) : ''
      const limits = yield* (yield* Chats).limits().pipe(Effect.orElseSucceed(() => undefined))
      return { pi: { version, found }, chatsCwd, ...(limits ? { limits } : {}) }
    }),
    event,
  )
})
