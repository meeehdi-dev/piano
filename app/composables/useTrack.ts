import type { UiFeatureId } from '#shared/utils/features'

/** Fire-and-forget usage beacon for UI-only features (server counts routes itself). */
export function useTrack() {
  return (feature: UiFeatureId) => {
    if (import.meta.client && typeof navigator.sendBeacon === 'function')
      navigator.sendBeacon('/api/usage', JSON.stringify({ feature }))
  }
}
