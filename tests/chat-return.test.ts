import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, watch } from 'vue'
import { useChatReturn } from '../app/composables/useChatReturn'
import { chatListState, newChatPath } from '../app/utils/chatPath'

// The composable runs on Nuxt auto-imports: stubbed here with real vue reactivity.
const tab = new Map<string, string>()
const chats = ref<{ id: string; active?: true; cwd: string; project?: string }[]>([])
const listedAt = ref(0)
const navigateTo = vi.fn()
const nuxtApp = { isHydrating: true }
const route = { params: { id: 'a' } }
let unmount: () => void
let activation: Promise<void> | undefined
let endActivation: () => void
const refresh = vi.fn(async () => {})
let onVisible: () => void
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  tab.clear()
  listedAt.value = 0
  navigateTo.mockClear()
  nuxtApp.isHydrating = true
  route.params.id = 'a'
  activation = undefined
  refresh.mockClear()
  scope = effectScope()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => tab.get(k) ?? null,
    setItem: (k: string, v: string) => void tab.set(k, v),
    removeItem: (k: string) => void tab.delete(k),
  })
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (_: string, fn: () => void) => (onVisible = fn),
    removeEventListener() {},
  })
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('onMounted', (fn: () => void) => fn())
  vi.stubGlobal('onBeforeUnmount', (fn: () => void) => (unmount = fn))
  vi.stubGlobal('useNuxtApp', () => nuxtApp)
  vi.stubGlobal('useRouter', () => ({ currentRoute: { value: route } }))
  vi.stubGlobal('useChats', () => ({ chats, listedAt, refresh, activation: () => activation }))
  vi.stubGlobal('chatListState', chatListState)
  vi.stubGlobal('newChatPath', newChatPath)
  vi.stubGlobal('navigateTo', navigateTo)
  vi.stubGlobal('$fetch', () => Promise.reject({ statusCode: 404 }))
})

const saved = JSON.stringify({ id: 'a', cwd: '/w', project: '/p' })
// Watchers of earlier tests would still react to the shared refs.
afterEach(() => scope.stop())
const open = (id = 'a', chat?: object) => scope.run(() => useChatReturn(ref(id), ref(chat as never)))!
const listArrives = async (list: typeof chats.value) => {
  chats.value = list
  listedAt.value = Date.now() + 1
  await nextTick()
  await new Promise((r) => setTimeout(r))
}

it('full load of the same chat: no activation, a closed chat redirects', async () => {
  tab.set('piano:open-chat', saved)
  const { isReturning } = open()
  expect(isReturning()).toBe(true)
  await listArrives([{ id: 'a', cwd: '/p', project: '/p' }])
  expect(navigateTo).toHaveBeenCalledWith('/?project=%2Fp', { replace: true })
})

it('full load of the same chat: an active one stays', async () => {
  tab.set('piano:open-chat', saved)
  const { isReturning } = open()
  await listArrives([{ id: 'a', active: true, cwd: '/p' }])
  expect(navigateTo).not.toHaveBeenCalled()
  expect(isReturning()).toBe(false)
})

it('full load of a deleted chat: the saved place', async () => {
  tab.set('piano:open-chat', saved)
  open()
  await listArrives([])
  expect(navigateTo).toHaveBeenCalledWith('/?project=%2Fp', { replace: true })
})

it('no return: no saved chat, another chat, or a navigation inside the app', () => {
  expect(open().isReturning()).toBe(false)
  tab.set('piano:open-chat', saved)
  expect(open('b').isReturning()).toBe(false)
  nuxtApp.isHydrating = false
  expect(open().isReturning()).toBe(false)
})

it('saves the loaded chat; unmount removes only its own entry', () => {
  open('a', { id: 'a', cwd: '/w', project: { path: '/p' } })
  expect(tab.get('piano:open-chat')).toBe(saved)
  unmount()
  expect(tab.has('piano:open-chat')).toBe(false)
  open('a', { id: 'a', cwd: '/w' })
  tab.set('piano:open-chat', '{"id":"b","cwd":"/x"}')
  unmount()
  expect(tab.get('piano:open-chat')).toBe('{"id":"b","cwd":"/x"}')
})

it('ignores a list requested before the return', async () => {
  tab.set('piano:open-chat', saved)
  const before = Date.now() - 1
  open()
  chats.value = []
  listedAt.value = before
  await nextTick()
  await new Promise((r) => setTimeout(r))
  expect(navigateTo).not.toHaveBeenCalled()
})

it('an absent chat stays when the GET fails with another error than 404', async () => {
  vi.stubGlobal('$fetch', () => Promise.reject({ statusCode: 500 }))
  tab.set('piano:open-chat', saved)
  open()
  await listArrives([])
  expect(navigateTo).not.toHaveBeenCalled()
})

it('a cancel during the GET stops the redirect', async () => {
  let notFound!: () => void
  vi.stubGlobal('$fetch', () => new Promise((_, reject) => (notFound = () => reject({ statusCode: 404 }))))
  tab.set('piano:open-chat', saved)
  const { cancel } = open()
  await listArrives([])
  cancel()
  notFound()
  await new Promise((r) => setTimeout(r))
  expect(navigateTo).not.toHaveBeenCalled()
})

it('a route change during the GET of an absent chat: no redirect', async () => {
  let notFound!: () => void
  vi.stubGlobal('$fetch', () => new Promise((_, reject) => (notFound = () => reject({ statusCode: 404 }))))
  tab.set('piano:open-chat', saved)
  open()
  await listArrives([])
  route.params.id = 'b' // the old page stays mounted while the next one loads
  notFound()
  await new Promise((r) => setTimeout(r))
  expect(navigateTo).not.toHaveBeenCalled()
})

it('an inactive chat that is not loaded and has no saved entry: no redirect', async () => {
  open()
  onVisible()
  await listArrives([{ id: 'a', cwd: '/w' }])
  expect(navigateTo).not.toHaveBeenCalled()
})

const closed = [{ id: 'a', cwd: '/w' }]
// Like useChats: the entry is gone once the activation has ended, even if its own refresh failed (no new list).
const activate = () => {
  const p = new Promise<void>((resolve) => {
    endActivation = () => {
      if (activation === p) activation = undefined
      resolve()
    }
  })
  activation = p
}
const end = async () => {
  endActivation()
  await new Promise((r) => setTimeout(r))
}
const returnDuringActivation = (id = ref('a')) => {
  nuxtApp.isHydrating = false
  const page = open(id as never, { id: 'a', cwd: '/w' })
  activate()
  onVisible()
  return page
}

it('a return during an activation is checked after it, with a list requested after it', async () => {
  returnDuringActivation()
  await listArrives(closed) // the PUT is not done: this list still shows the chat closed
  expect(navigateTo).not.toHaveBeenCalled()
  const before = Date.now() - 1
  await end()
  expect(refresh).toHaveBeenCalled()
  listedAt.value = before // was in flight from before the end
  await nextTick()
  expect(navigateTo).not.toHaveBeenCalled()
  await listArrives([...closed])
  expect(navigateTo).toHaveBeenCalledWith('/', { replace: true })
})

it('a return during an activation waits for a newer activation too', async () => {
  const { cancel } = returnDuringActivation()
  const endFirst = endActivation
  cancel() // a send
  activate()
  onVisible()
  endFirst()
  await new Promise((r) => setTimeout(r))
  await listArrives(closed)
  expect(navigateTo).not.toHaveBeenCalled()
})

it.each(['send', 'id change', 'unmount'])('%s cancels a return that waits for an activation', async (how) => {
  const id = ref('a')
  const { cancel } = returnDuringActivation(id)
  const act: Record<string, () => unknown> = { send: cancel, 'id change': () => (id.value = 'b'), unmount }
  act[how]!()
  await nextTick()
  await end()
  await listArrives([...closed, { id: 'b', cwd: '/w' }])
  expect(refresh).not.toHaveBeenCalled()
  expect(navigateTo).not.toHaveBeenCalled()
})
