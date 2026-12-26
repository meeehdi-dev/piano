/** DTOs shared by the settings, instructions APIs and the settings modal. */

type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
type QueueMode = 'all' | 'one-at-a-time'
/** Allow-listed keys of <agentDir>/settings.json; null = unset (pi's default applies). */
export interface PiSettings {
  defaultProvider: string | null
  defaultModel: string | null
  defaultThinkingLevel: ThinkingLevel | null
  steeringMode: QueueMode | null
  followUpMode: QueueMode | null
  retry: {
    enabled: boolean | null
    maxRetries: number | null
    baseDelayMs: number | null
    maxAgentDelayMs: number | null
  }
  compaction: { enabled: boolean | null; reserveTokens: number | null; keepRecentTokens: number | null }
}
/** GET/PUT /api/settings. `defaults` = pi's documented defaults (settings.md); `error` = file cannot be read or is not valid JSON (read-only until fixed). */
export interface SettingsResponse {
  settings: PiSettings
  defaults: PiSettings
  error?: string
}
/** PUT /api/settings body: only the fields to change; null deletes the key. Unknown fields → 400. Lock busy or broken file → 409. */
export type SettingsPatch = Partial<Omit<PiSettings, 'retry' | 'compaction'>> & {
  retry?: Partial<PiSettings['retry']>
  compaction?: Partial<PiSettings['compaction']>
}
/** GET/PUT /api/settings/piano: piano's own <dataDir>/settings.json. `error` = file cannot be read or is not valid JSON. */
export interface PianoSettings {
  /** null = Automatic. */
  titleModel: { provider: string; modelId: string } | null
  /** Daily cleanup (server/services/Prune.ts). Default true; false when the file is broken. */
  prune: boolean
  error?: string
}
/** PUT /api/settings/piano body: exactly one key. */
export type PianoPatch = Pick<PianoSettings, 'titleModel'> | Pick<PianoSettings, 'prune'>
/** GET/PUT /api/instructions: <agentDir>/AGENTS.md ('' when missing). */
export interface Instructions {
  text: string
}
