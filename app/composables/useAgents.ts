import type { Agent, AgentCreate, AgentPatch } from '#shared/types/agent'

/** Shared agent list (sidebar), Call refresh() after create/update/delete. */
export const useAgents = () => {
  const agents = useState<Agent[]>('agents', () => [])
  const refresh = async () => {
    try { agents.value = await $fetch<Agent[]>('/api/agents') } catch { /* keep the stale list */ }
  }
  const create = async (body: AgentCreate) => {
    const a = await $fetch<Agent>('/api/agents', { method: 'POST', body })
    void refresh()
    return a
  }
  const update = async (id: string, patch: AgentPatch) => {
    const a = await $fetch<Agent>(`/api/agents/${id}`, { method: 'PATCH', body: patch })
    void refresh()
    return a
  }
  const remove = async (id: string) => {
    await $fetch(`/api/agents/${id}`, { method: 'DELETE' })
    await refresh()
  }
  /** Optimistic: `ids` = the agents in the new order. */
  const reorder = async (ids: string[]) => {
    const by = new Map(agents.value.map(a => [a.id, a]))
    agents.value = ids.flatMap(id => by.get(id) ?? [])
    try { await $fetch('/api/agents/order', { method: 'PUT', body: { ids } }) } catch { useToast().add({ title: 'Could not reorder agents', color: 'error' }) }
    await refresh()
  }
  return { agents, refresh, create, update, remove, reorder }
}
