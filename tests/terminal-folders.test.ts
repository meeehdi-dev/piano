import { beforeEach, expect, it, vi } from 'vitest'
import { useTerminalFolders } from '../app/composables/useChats'

let answer: ((list: string[]) => void)[] = []
beforeEach(() => {
  answer = []
  const state = { value: [] as string[] }
  vi.stubGlobal('useState', () => state)
  vi.stubGlobal('$fetch', () => new Promise<string[]>((resolve) => answer.push(resolve)))
})

it('drops an answer that was in flight when a shell started or ended', async () => {
  const t = useTerminalFolders()
  const before = t.refresh()
  t.mark('/a', true)
  answer[0]!([]) // read before the shell started
  await before
  expect(t.folders.value).toEqual(['/a'])

  const running = t.refresh()
  t.mark('/a', false)
  answer[2]!(['/a']) // read before the shell ended
  await running
  expect(t.folders.value).toEqual([])
})

it('takes the newest answer', async () => {
  const t = useTerminalFolders()
  const first = t.refresh()
  const second = t.refresh()
  answer[1]!(['/b'])
  answer[0]!(['/old'])
  await Promise.all([first, second])
  expect(t.folders.value).toEqual(['/b'])
})
