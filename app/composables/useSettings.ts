import type { Instructions, PianoSettings, SettingsPatch, SettingsResponse } from '#shared/types/settings'

/** settings.json (allow-listed keys), the global AGENTS.md and piano's own settings. */
export const useSettings = () => {
  const res = useState<SettingsResponse | null>('settings', () => null)
  const instructions = useState<string | null>('instructions', () => null)
  const piano = useState<PianoSettings | null>('piano-settings', () => null)
  const load = async () => {
    const [s, i, p] = await Promise.all([
      $fetch<SettingsResponse>('/api/settings'),
      $fetch<Instructions>('/api/instructions'),
      $fetch<PianoSettings>('/api/settings/piano'),
    ])
    res.value = s
    instructions.value = i.text
    piano.value = p
  }
  const save = async (patch: SettingsPatch) => {
    res.value = await $fetch<SettingsResponse>('/api/settings', { method: 'PUT', body: patch })
  }
  const saveInstructions = async (text: string) => {
    instructions.value = (await $fetch<Instructions>('/api/instructions', { method: 'PUT', body: { text } })).text
  }
  const savePiano = async (body: Pick<PianoSettings, 'titleModel'>) => {
    piano.value = await $fetch<PianoSettings>('/api/settings/piano', { method: 'PUT', body })
  }
  return { res, instructions, piano, load, save, saveInstructions, savePiano }
}
