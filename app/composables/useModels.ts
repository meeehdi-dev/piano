import type { ChatModel, ModelOption } from '#shared/types/chat'

/** Model list (fetched once per session, reloaded on error) and the global default from model_access. */
export const useModels = () => {
  const models = useState<ModelOption[]>('models', () => [])
  const defaultModel = useState<ChatModel | null>('default-model', () => null)
  const loaded = useState('models-loaded', () => false) // internal: skip refetch once loaded
  const load = async () => {
    const headers = useRequestHeaders(['cookie'])
    if (loaded.value) return
    try {
      const [list, access] = await Promise.all([
        $fetch<ModelOption[]>('/api/model-access/models', { headers }),
        $fetch<{ provider: string | null; modelId: string | null; thinkingLevel: string | null } | null>('/api/model-access', { headers }),
      ])
      models.value = list
      defaultModel.value = access?.provider && access.modelId
        ? { provider: access.provider, modelId: access.modelId, ...(access.thinkingLevel ? { thinkingLevel: access.thinkingLevel } : {}) }
        : null
      loaded.value = true
    } catch { loaded.value = false } // retried on the next load()
  }
  return { models, defaultModel, load }
}
