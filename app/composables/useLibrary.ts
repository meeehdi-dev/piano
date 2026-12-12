import type { LibraryInput, LibraryItem, SkillInput } from '#shared/types/library'

/** Skills or prompts (same API shape). */
export const useLibrary = (kind: 'skills' | 'prompts') => {
  const items = useState<LibraryItem[]>(`library-${kind}`, () => [])
  const refresh = async () => {
    items.value = await $fetch<LibraryItem[]>(`/api/${kind}`)
  }
  const create = async (body: (LibraryInput | SkillInput) & { name: string }) => {
    const r = await $fetch<LibraryItem>(`/api/${kind}`, { method: 'POST', body })
    await refresh()
    return r
  }
  const update = async (name: string, body: LibraryInput | SkillInput) => {
    const r = await $fetch<LibraryItem>(`/api/${kind}/${encodeURIComponent(name)}`, { method: 'PUT', body })
    await refresh()
    return r
  }
  const remove = async (name: string) => {
    await $fetch(`/api/${kind}/${encodeURIComponent(name)}`, { method: 'DELETE' })
    await refresh()
  }
  return { items, refresh, create, update, remove }
}
