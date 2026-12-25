export type SettingsSection =
  | 'general'
  | 'queue'
  | 'retry'
  | 'compaction'
  | 'instructions'
  | 'agents'
  | 'skills'
  | 'prompts'
  | 'piano'
export const useSettingsModal = () => {
  const state = useState('settings-modal', () => ({
    open: false,
    section: 'general' as SettingsSection,
    agent: undefined as string | 'new' | undefined,
  }))
  const open = (section: SettingsSection = 'general', agent?: string | 'new') => {
    state.value = { open: true, section, agent }
  }
  return { state, open }
}
