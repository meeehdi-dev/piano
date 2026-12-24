import { Effect } from 'effect'
import { mkdirSync } from 'node:fs'
import { AppConfig } from '../services/Config'
import { Terminals } from '../services/Terminals'
import { disposeRuntime, getRuntime } from '../utils/runtime'

export default defineNitroPlugin(async (nitroApp) => {
  // Builds the layers (validates config, opens the DB, migrates), then ensures the Chats folder exists.
  let closeShells: () => Promise<void>
  try {
    const { chatsCwd, terminals } = await getRuntime().runPromise(
      Effect.gen(function* () {
        return { ...(yield* AppConfig), terminals: yield* Terminals }
      }),
    )
    closeShells = terminals.closeAll
    mkdirSync(chatsCwd, { recursive: true })
  } catch (e) {
    console.error('[piano] boot failed:', e instanceof Error ? e.message : e)
    // Stop rather than serve 500s. Dev keeps running so the env can be fixed.
    if (!import.meta.dev) process.exit(1)
    await disposeRuntime()
    return
  }
  nitroApp.hooks.hook('close', () => disposeRuntime())
  // Nitro runs `close` only once every SSE stream ended (up to 30 s): end the shells on the signal itself.
  // Nitro's graceful shutdown listens to these too and does the exit.
  if (!import.meta.dev && !process.env.NITRO_SHUTDOWN_DISABLED)
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void closeShells())
})
