import { Effect } from 'effect'
import { disposeRuntime, getRuntime } from '../utils/runtime'
import { getAuthKit } from '../utils/auth'

export default defineNitroPlugin(async (nitroApp) => {
  // Builds the layers: validates config, opens the DB, runs migrations. Then auth (its own migrations + setup gate).
  try {
    await getRuntime().runPromise(Effect.void)
    const { gate } = await getAuthKit()
    // Printed once per boot, only without an owner and without SETUP_TOKEN.
    if (gate.generatedCode) console.log(`piano setup code: ${gate.generatedCode}`)
    if (gate.hasEnvToken) console.warn('[piano] SETUP_TOKEN is set: setup/recovery mode is ON. Remove it after use.')
  } catch (e) {
    console.error('[piano] boot failed:', e instanceof Error ? e.message : e)
    // A misconfigured container should stop, not serve 500s. Dev keeps running so .env can be fixed.
    if (!import.meta.dev) process.exit(1)
    await disposeRuntime()
    return
  }
  nitroApp.hooks.hook('close', () => disposeRuntime())
})
