import { Effect } from 'effect'
import { disposeRuntime, getRuntime } from '../utils/runtime'

export default defineNitroPlugin(async (nitroApp) => {
  // Builds the layers: validates config, opens the DB, runs migrations.
  try {
    await getRuntime().runPromise(Effect.void)
  } catch (e) {
    console.error('[piano] boot failed:', e instanceof Error ? e.message : e)
    // A misconfigured container should stop, not serve 500s. Dev keeps running so .env can be fixed.
    if (!import.meta.dev) process.exit(1)
    await disposeRuntime()
    return
  }
  nitroApp.hooks.hook('close', () => disposeRuntime())
})
