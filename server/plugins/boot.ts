import { Effect } from 'effect'
import { mkdirSync } from 'node:fs'
import { AppConfig } from '../services/Config'
import { disposeRuntime, getRuntime } from '../utils/runtime'

export default defineNitroPlugin(async (nitroApp) => {
  // Builds the layers (validates config, opens the DB, migrates), then ensures the Chats folder exists.
  try {
    const { chatsCwd } = await getRuntime().runPromise(
      Effect.gen(function* () {
        return yield* AppConfig
      }),
    )
    mkdirSync(chatsCwd, { recursive: true })
  } catch (e) {
    console.error('[piano] boot failed:', e instanceof Error ? e.message : e)
    // Stop rather than serve 500s. Dev keeps running so the env can be fixed.
    if (!import.meta.dev) process.exit(1)
    await disposeRuntime()
    return
  }
  nitroApp.hooks.hook('close', () => disposeRuntime())
})
