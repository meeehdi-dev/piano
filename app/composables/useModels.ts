import type { ChatModel, ModelOption, ModelsResponse } from '#shared/types/chat'

/** Model list (fetched once per session, reloaded on error) and pi's default model. */
export const useModels = () => {
  const models = useState<ModelOption[]>('models', () => [])
  const defaultModel = useState<ChatModel | null>('default-model', () => null)
  const loaded = useState('models-loaded', () => false) // internal: skip refetch once loaded
  const load = async () => {
    const headers = useRequestHeaders(['cookie'])
    if (loaded.value) return
    try {
      const r = await $fetch<ModelsResponse>('/api/models', { headers })
      models.value = r.models
      defaultModel.value = r.defaults
      loaded.value = true
    } catch { loaded.value = false } // retried on the next load()
  }
  return { models, defaultModel, load }
}
