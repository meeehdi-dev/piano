import type { Instructions, SettingsPatch, SettingsResponse } from '#shared/types/settings'

/** settings.json (allow-listed keys) + the global AGENTS.md. */
export const useSettings = () => {
  const res = useState<SettingsResponse | null>('settings', () => null)
  const instructions = useState<string | null>('instructions', () => null)
  const load = async () => {
    const [s, i] = await Promise.all([
      $fetch<SettingsResponse>('/api/settings'),
      $fetch<Instructions>('/api/instructions'),
    ])
    res.value = s
    instructions.value = i.text
  }
  const save = async (patch: SettingsPatch) => {
    res.value = await $fetch<SettingsResponse>('/api/settings', { method: 'PUT', body: patch })
  }
  const saveInstructions = async (text: string) => {
    instructions.value = (await $fetch<Instructions>('/api/instructions', { method: 'PUT', body: { text } })).text
  }
  return { res, instructions, load, save, saveInstructions }
}
