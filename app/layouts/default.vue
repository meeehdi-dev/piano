<script setup lang="ts">
import type { ChatStatus, ChatSummary } from '#shared/types/chat'

const { chats } = useChats()
const nuxtApp = useNuxtApp()
useChatsPolling()
const {
  projects,
  refresh: refreshProjects,
  worktrees: allWorktrees,
  refreshWorktrees,
  gitStats,
  refreshGit,
  fetchGit,
  reorder: reorderProjects,
} = useProjects()
const { attrs: dragAttrs, bar } = useDragSort()
const { agents: allAgents, refresh: refreshAgents, reorder: reorderAgents } = useAgents()
const agents = computed(() => allAgents.value.filter(isSidebarAgent))
const agentKeys = computed(() => agents.value.map((a) => a.id))
const projectKeys = computed(() => projects.value.map((p) => p.path))
const { projectItems, terminalItem, openProjectForm, agentItems, openAgentForm } = useRowActions()
usePoll(refreshAgents, 15000)
usePoll(refreshProjects, 15000)
usePoll(refreshWorktrees, 15000)
usePoll(refreshGit, 15000)
onMounted(() => {
  void fetchGit()
})

// Mobile drawer (native Nuxt UI): the settings modal closes it.
const sidebarOpen = useSidebarOpen()
const closeSidebar = () => {
  sidebarOpen.value = false
}
const settingsOpen = computed(() => useSettingsModal().state.value.open)
watch(settingsOpen, (o) => o && closeSidebar())
const { chatSearch } = useRowActions()
const searchOpen = computed(() => !!chatSearch.value)
watch(searchOpen, (o) => o && closeSidebar())

// iOS pans the layout viewport when the keyboard opens instead of resizing it: size the fixed root to the visual viewport and translate it by the pan offset.
onMounted(() => {
  const vv = window.visualViewport
  if (!vv) return
  const sync = () => {
    const s = document.documentElement.style
    s.setProperty('--app-height', `${vv.height}px`)
    s.setProperty('--app-top', `${vv.offsetTop}px`)
  }
  sync()
  vv.addEventListener('resize', sync)
  vv.addEventListener('scroll', sync)
  onScopeDispose(() => {
    vv.removeEventListener('resize', sync)
    vv.removeEventListener('scroll', sync)
  })
})

const { muted, play } = useChime()
let prev = new Map<string, ChatStatus>()
watch(chats, (list) => {
  if (finished(prev, list).length) play()
  prev = new Map(list.map((c) => [c.id, c.status]))
})
// Tab badge while any chat waits for input or has an unread reply: red dot on the favicon plus a "(n)" title prefix.
// The one keyed favicon link has its href swapped in place: browsers don't reliably revert to the static link once a link is removed.
const waiting = computed(() => chats.value.filter((c) => c.status === 'blocked' || c.status === 'done').length)
const faviconSvg = ref('')
onMounted(async () => {
  faviconSvg.value = await $fetch<string>('/favicon.svg', { responseType: 'text' })
})
useHead(() => ({
  titleTemplate: (t) => (waiting.value ? `(${waiting.value}) ${t ?? 'piano'}` : (t ?? 'piano')),
  link: [
    {
      key: 'favicon',
      rel: 'icon',
      type: 'image/svg+xml',
      href:
        waiting.value && faviconSvg.value
          ? `data:image/svg+xml,${encodeURIComponent(faviconSvg.value.replace('</svg>', '<circle cx="82%" cy="18%" r="18%" fill="#ef4444"/></svg>'))}`
          : '/favicon.svg',
    },
  ],
}))
const route = useRoute()
const newIn = (k: 'project' | 'agent' | 'worktree', v: string) => route.path === '/' && route.query[k] === v
const projectTo = (p: { path: string }) => `/?project=${encodeURIComponent(p.path)}`
const agentTo = (a: { id: string }) => `/?agent=${a.id}`
// `/` with no target opens a new chat in the first agent.
const agentActive = (a: { id: string }) =>
  newIn('agent', a.id) || (route.path === '/' && !Object.keys(route.query).length && agents.value[0]?.id === a.id)
// Server order (manual, new chats on top) is kept in every list. Leftover chats (deleted agents/projects) are not listed.
const agentChats = (a: { id: string }) => chats.value.filter((c) => c.agent === a.id)
// A project's chats include those in its worktrees.
const projectChats = (path: string) => chats.value.filter((c) => c.project === path)
// Project-folder chats; worktree chats are listed under their worktree row.
const folderChats = (path: string) => chats.value.filter((c) => c.project === path && c.cwd === path)
const worktreeChats = (cwd: string) => chats.value.filter((c) => c.branch && c.cwd === cwd)
// Live worktrees from the server, plus any worktree a chat still points at.
const worktreesOf = (path: string) => {
  const by = new Map<string, { cwd: string; project: string; branch: string; missing: boolean }>()
  for (const w of allWorktrees.value)
    if (w.project === path && !w.missing)
      by.set(w.cwd, { cwd: w.cwd, project: path, branch: w.branch, missing: !!w.missing })
  for (const c of chats.value)
    if (c.project === path && c.branch && c.cwd !== path && !by.has(c.cwd))
      by.set(c.cwd, { cwd: c.cwd, project: path, branch: c.branch, missing: !!c.missing })
  return [...by.values()]
}
const wtName = (w: { cwd: string }) => w.cwd.split('/').filter(Boolean).pop() || w.cwd
const wtTo = (cwd: string) => `/?worktree=${encodeURIComponent(cwd)}`
const { askCloseWorktree, askCloseWorktreeAt } = useChatMenu()
const worktreeItems = (w: { cwd: string; project: string; branch: string; missing: boolean }) => {
  const list = worktreeChats(w.cwd)
  return [
    w.missing
      ? [
          {
            label: 'Move back to project…',
            icon: 'i-lucide-undo-2',
            disabled: !list.length,
            onSelect: () => askCloseWorktree(list[0]!, undefined, list),
          },
        ]
      : [
          terminalItem(w.cwd),
          // Several chats are fine: the dialog offers "Trash all chats" (moving back needs a single chat).
          // Unmerged or dirty is fine too: the dialog warns and discards.
          {
            label: 'Close worktree…',
            icon: 'i-lucide-git-branch-minus',
            onSelect: () => (list.length ? askCloseWorktree(list[0]!) : askCloseWorktreeAt(w)),
          },
        ],
  ]
}
const revealed =
  'lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
// Tree connectors from spk's voice member list (AppSidebar.vue); deeper level = darker.
const treeBase =
  'relative before:pointer-events-none before:absolute before:top-0 before:-left-3 before:h-4 before:w-2.5 before:rounded-bl-md before:border-b-2 before:border-l-2 before:border-(--tree) after:pointer-events-none after:absolute after:inset-y-0 after:-left-3 after:border-l-2 after:border-(--tree)'
const tree1 = `${treeBase} last:after:hidden`
const { isCollapsed, toggle, expand } = useTreeCollapse()
const openId = computed(() => (route.path.startsWith('/chat/') ? String(route.params.id) : undefined))
const shownOf = (list: ChatSummary[]) => visibleChats(list, openId.value).shown.length
const order = ['blocked', 'running', 'done', 'idle'] as const
const words = { blocked: 'waiting', running: 'running', done: 'unread', idle: 'idle' }
// Shown chats plus any live (running, waiting, unread) one, one section per status.
const chatsBadge = (list: ChatSummary[], name: string) => {
  const shown = new Set(visibleChats(list, openId.value).shown)
  const counted = list.filter((c) => shown.has(c) || c.status !== 'idle')
  const n = counted.length
  const parts = order
    .map((status) => ({ status, count: counted.filter((c) => c.status === status).length }))
    .filter((x) => x.count)
  const note = parts.map((x) => `${x.count} ${words[x.status]}`).join(', ')
  return {
    n,
    parts,
    tip: `${n} ${n === 1 ? 'chat' : 'chats'} (${note})`,
    label: `Show ${n} ${n === 1 ? 'chat' : 'chats'} of ${name}, ${note}`,
  }
}
const projectBadge = (p: { path: string; name: string }) => chatsBadge(projectChats(p.path), p.name)
// A collapsed branch holding the open chat opens again (only when the open chat or its place changes, so collapsing it by hand sticks).
const openChat = computed(() => chats.value.find((x) => x.id === openId.value))
const logoTo = computed(() => (openChat.value ? newChatPath(openChat.value) : '/'))
const openKeys = computed(() => {
  const c = chats.value.find((x) => x.id === openId.value)
  return c ? chatKeys(c).join('\n') : ''
})
watch(openKeys, (k) => k && expand(k.split('\n')), { immediate: true })
const railLink = 'grid size-9 place-items-center rounded-md text-toned'
// Nuxt UI saves the width while dragging; a drop that collapses restores the width from drag start
// (synced to the sidebar's own cookie ref via Nuxt's BroadcastChannel).
const sidebarCookie = useCookie<{ size: number; collapsed: boolean } | undefined>('dashboard-sidebar-main', {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
})
const onResizeStart = (e: MouseEvent | TouchEvent, start: (e: any) => void) => {
  const size = sidebarCookie.value?.size
  start(e)
  const ends = e.type === 'mousedown' ? ['mouseup'] : ['touchend', 'touchcancel']
  const end = () => {
    ends.forEach((t) => document.removeEventListener(t, end))
    if (size && document.getElementById('dashboard-sidebar-main')?.dataset.collapsed === 'true')
      sidebarCookie.value = { size, collapsed: true }
  }
  ends.forEach((t) => document.addEventListener(t, end))
}
</script>

<template>
  <!-- Width and collapsed state persist in a cookie (as spk). -->
  <UDashboardGroup
    class="bottom-auto h-(--app-height,100dvh) translate-y-(--app-top,0px) ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)]"
    unit="px"
    :storage-options="{ maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' }"
  >
    <UDashboardSidebar
      id="main"
      v-model:open="sidebarOpen"
      resizable
      collapsible
      :min-size="224"
      :max-size="480"
      :default-size="288"
      :collapsed-size="64"
      class="bg-(--ui-bg-base)"
      mode="drawer"
      :menu="{ direction: 'left', handle: false, closeThreshold: 0.15 }"
      :ui="{
        body: 'gap-2 p-2 pt-0 sm:px-2 touch-pan-y',
        header: 'justify-center p-2 sm:px-2',
        footer: 'p-2 sm:px-2 pb-[max(--spacing(2),env(safe-area-inset-bottom))]',
        content: 'bg-(--ui-bg-base) ps-[env(safe-area-inset-left)] flex-col w-80 rounded-none',
      }"
    >
      <template #resize-handle="{ onMouseDown, onTouchStart, onDoubleClick, ui }">
        <UDashboardResizeHandle
          aria-controls="dashboard-sidebar-main"
          data-slot="handle"
          :class="ui.handle()"
          @mousedown="onResizeStart($event, onMouseDown)"
          @touchstart="onResizeStart($event, onTouchStart)"
          @dblclick="onDoubleClick"
        />
      </template>
      <template #header="{ collapsed }">
        <!-- Same hook as UDashboardSidebarCollapse: keeps the stored width (slot `collapse(false)` resets it to default). -->
        <button
          v-if="collapsed"
          type="button"
          aria-label="Expand sidebar"
          class="group grid size-9 place-items-center rounded-md text-primary hover:bg-elevated"
          @click="nuxtApp.hooks.callHook('dashboard:sidebar:collapse', false)"
        >
          <UIcon
            name="i-lucide-piano"
            class="size-6 group-hover:hidden group-focus-visible:hidden"
            aria-hidden="true"
          />
          <UIcon
            name="i-lucide-panel-left-open"
            class="hidden size-5 text-toned group-hover:block group-focus-visible:block"
            aria-hidden="true"
          />
        </button>
        <div v-else class="relative flex w-full items-center justify-center">
          <NuxtLink
            :to="logoTo"
            @click="closeSidebar"
            class="flex items-center justify-center gap-2 text-2xl font-bold text-primary"
            aria-label="piano"
          >
            <UIcon name="i-lucide-piano" class="size-6 shrink-0" aria-hidden="true" /><span>piano</span>
          </NuxtLink>
          <UDashboardSidebarCollapse color="neutral" variant="ghost" class="absolute end-1" />
        </div>
      </template>
      <template #default="{ collapsed }">
        <template v-if="!collapsed">
          <section aria-labelledby="agents-h" class="flex flex-col rounded-lg bg-(--ui-bg-panel)">
            <div class="title-divider grid grid-cols-[1fr_auto_1fr] items-center gap-2 p-2">
              <h2 id="agents-h" class="col-start-2 flex items-center gap-1.5 text-base font-semibold text-muted">
                <UIcon name="i-lucide-bot" class="size-5 text-primary" aria-hidden="true" />Agents
              </h2>
              <UTooltip text="New agent">
                <UButton
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="ghost"
                  aria-label="New agent"
                  class="col-start-3 justify-self-end"
                  @click="openAgentForm()"
                />
              </UTooltip>
            </div>
            <nav aria-label="Agents" class="p-1">
              <ul>
                <li
                  v-for="a in agents"
                  :key="a.id"
                  class="relative"
                  v-bind="dragAttrs('agents', a.id, agentKeys, reorderAgents)"
                >
                  <DropBar :at="bar('agents', a.id)" />
                  <UContextMenu :items="agentItems(a)">
                    <div class="group relative">
                      <NuxtLink
                        :to="agentTo(a)"
                        @click="closeSidebar"
                        class="flex items-center gap-2 rounded-md p-2 pointer-coarse:p-2.5 after:w-5 after:shrink-0 after:content-[''] text-sm"
                        :class="[
                          agentActive(a)
                            ? 'bg-primary/20 font-medium text-highlighted'
                            : 'text-toned hover:bg-elevated',
                        ]"
                        :aria-current="agentActive(a) ? 'page' : undefined"
                        ><UIcon
                          :name="`i-lucide-${a.icon ?? 'bot'}`"
                          class="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        /><span class="truncate">{{ a.name }}</span>
                        <TreeBadge
                          v-if="isCollapsed(`agent:${a.id}`) && chatsBadge(agentChats(a), a.name).n"
                          :id="`ag-${a.id}-badge`"
                          :parts="chatsBadge(agentChats(a), a.name).parts"
                          :tip="chatsBadge(agentChats(a), a.name).tip"
                          :label="chatsBadge(agentChats(a), a.name).label"
                          @click.stop.prevent="toggle(`agent:${a.id}`, `ag-${a.id}-strip`)"
                        />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="agentItems(a)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :aria-label="`Options for ${a.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="shownOf(agentChats(a)) && !isCollapsed(`agent:${a.id}`)"
                    :dom-id="`ag-${a.id}`"
                    what="chats"
                    :name="a.name"
                    :level="1"
                    collapsible
                    @toggle="toggle(`agent:${a.id}`, `ag-${a.id}-badge`)"
                  >
                    <ChatGroup :chats="agentChats(a)" :label="a.name" :level-class="tree1" />
                  </TreeBranch>
                </li>
              </ul>
            </nav>
          </section>
          <section aria-labelledby="projects-h" class="flex flex-col rounded-lg bg-(--ui-bg-panel)">
            <div class="title-divider grid grid-cols-[1fr_auto_1fr] items-center gap-2 p-2">
              <h2 id="projects-h" class="col-start-2 flex items-center gap-1.5 text-base font-semibold text-muted">
                <UIcon name="i-lucide-folder" class="size-5 text-primary" aria-hidden="true" />Projects
              </h2>
              <UTooltip text="New project">
                <UButton
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="ghost"
                  aria-label="New project"
                  class="col-start-3 justify-self-end"
                  @click="openProjectForm()"
                />
              </UTooltip>
            </div>
            <nav aria-label="Projects" class="p-1">
              <p v-if="!projects.length" class="p-2 text-sm text-muted">No projects yet</p>
              <ul>
                <li
                  v-for="p in projects"
                  :key="p.path"
                  class="relative"
                  v-bind="dragAttrs('projects', p.path, projectKeys, reorderProjects)"
                >
                  <DropBar :at="bar('projects', p.path)" />
                  <UContextMenu :items="projectItems(p)">
                    <div class="group relative">
                      <NuxtLink
                        :to="projectTo(p)"
                        @click="closeSidebar"
                        class="flex items-center gap-2 rounded-md p-2 pointer-coarse:p-2.5 after:w-5 after:shrink-0 after:content-[''] text-sm"
                        :class="
                          newIn('project', p.path)
                            ? 'bg-primary/20 font-medium text-highlighted'
                            : 'text-toned hover:bg-elevated'
                        "
                        :aria-current="newIn('project', p.path) ? 'page' : undefined"
                        ><UIcon
                          :name="`i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`"
                          class="size-4 shrink-0 text-primary"
                          :class="(shownOf(folderChats(p.path)) || worktreesOf(p.path).length) && 'cursor-pointer'"
                          aria-hidden="true"
                          @click="
                            (e: MouseEvent) => {
                              // mouse shortcut for the strip/badge, which stay the keyboard path
                              if (!shownOf(folderChats(p.path)) && !worktreesOf(p.path).length) return
                              e.preventDefault()
                              e.stopPropagation()
                              toggle(`project:${p.path}`)
                            }
                          "
                        /><span class="truncate">{{ p.name }}</span>
                        <GitStat
                          v-if="p.git && gitStats[p.path]"
                          :branch="gitStats[p.path]?.branch"
                          :stat="gitStats[p.path]"
                          :cwd="p.path"
                        />
                        <TreeBadge
                          v-if="isCollapsed(`project:${p.path}`) && projectBadge(p).n"
                          :id="`pr-${p.path}-badge`"
                          :parts="projectBadge(p).parts"
                          :tip="projectBadge(p).tip"
                          :label="projectBadge(p).label"
                          @click.stop.prevent="toggle(`project:${p.path}`, `pr-${p.path}-strip`)"
                        />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="projectItems(p)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :aria-label="`Options for ${p.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="
                      (shownOf(folderChats(p.path)) || worktreesOf(p.path).length) && !isCollapsed(`project:${p.path}`)
                    "
                    :dom-id="`pr-${p.path}`"
                    what="chats"
                    :name="p.name"
                    :level="1"
                    collapsible
                    @toggle="toggle(`project:${p.path}`, `pr-${p.path}-badge`)"
                  >
                    <ChatGroup :chats="folderChats(p.path)" :label="p.name" :level-class="tree1" />
                    <li v-for="w in worktreesOf(p.path)" :key="w.cwd" :class="tree1">
                      <UContextMenu :items="worktreeItems(w)">
                        <div class="group relative">
                          <NuxtLink
                            v-if="!w.missing"
                            :to="wtTo(w.cwd)"
                            @click="closeSidebar"
                            class="flex items-center gap-2 rounded-md p-2 pointer-coarse:p-2.5 after:w-5 after:shrink-0 after:content-[''] text-sm"
                            :class="[
                              newIn('worktree', w.cwd)
                                ? 'bg-primary/20 font-medium text-highlighted'
                                : 'text-toned hover:bg-elevated',
                            ]"
                            :aria-current="newIn('worktree', w.cwd) ? 'page' : undefined"
                            ><UIcon name="i-lucide-git-branch" class="size-4 shrink-0" aria-hidden="true" /><span
                              class="truncate"
                              >{{ wtName(w) }}</span
                            >
                            <GitStat :branch="w.branch" :stat="gitStats[w.cwd]" :cwd="w.cwd" worktree />
                            <TreeBadge
                              v-if="isCollapsed(`worktree:${w.cwd}`) && chatsBadge(worktreeChats(w.cwd), wtName(w)).n"
                              :id="`wt-${w.cwd}-badge`"
                              :parts="chatsBadge(worktreeChats(w.cwd), wtName(w)).parts"
                              :tip="chatsBadge(worktreeChats(w.cwd), wtName(w)).tip"
                              :label="chatsBadge(worktreeChats(w.cwd), wtName(w)).label"
                              @click.stop.prevent="toggle(`worktree:${w.cwd}`, `wt-${w.cwd}-strip`)"
                            />
                          </NuxtLink>
                          <div
                            v-else
                            class="flex items-center gap-2 rounded-md p-2 pointer-coarse:p-2.5 after:w-5 after:shrink-0 after:content-[''] text-sm text-dimmed"
                          >
                            <UIcon name="i-lucide-git-branch-minus" class="size-4 shrink-0" aria-hidden="true" /><span
                              class="truncate"
                              >{{ wtName(w) }}</span
                            >
                            <UPopover v-if="worktreeChats(w.cwd).length" :content="{ side: 'right', align: 'start' }">
                              <button
                                type="button"
                                :aria-label="`branch ${wtName(w)}, worktree removed`"
                                class="inline-flex h-5 shrink-0 cursor-pointer items-center rounded-md bg-(--ui-bg-base) px-1 py-0.5 text-xs text-dimmed"
                              >
                                removed
                              </button>
                              <template #content>
                                <div class="flex max-w-xs flex-col gap-2 p-2 text-sm">
                                  <p class="text-muted">The worktree folder is gone.</p>
                                  <UButton
                                    color="neutral"
                                    variant="soft"
                                    size="sm"
                                    icon="i-lucide-undo-2"
                                    @click="askCloseWorktree(worktreeChats(w.cwd)[0]!, undefined, worktreeChats(w.cwd))"
                                    >Move back to project…</UButton
                                  >
                                </div>
                              </template>
                            </UPopover>
                            <TreeBadge
                              v-if="isCollapsed(`worktree:${w.cwd}`) && chatsBadge(worktreeChats(w.cwd), wtName(w)).n"
                              :id="`wt-${w.cwd}-badge`"
                              :parts="chatsBadge(worktreeChats(w.cwd), wtName(w)).parts"
                              :tip="chatsBadge(worktreeChats(w.cwd), wtName(w)).tip"
                              :label="chatsBadge(worktreeChats(w.cwd), wtName(w)).label"
                              @click.stop.prevent="toggle(`worktree:${w.cwd}`, `wt-${w.cwd}-strip`)"
                            />
                          </div>
                          <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center" :class="revealed">
                            <UDropdownMenu :items="worktreeItems(w)" :content="{ align: 'end' }">
                              <UButton
                                icon="i-lucide-ellipsis"
                                color="neutral"
                                variant="ghost"
                                size="xs"
                                :aria-label="`Options for ${wtName(w)}`"
                              />
                            </UDropdownMenu>
                          </div>
                        </div>
                      </UContextMenu>
                      <TreeBranch
                        v-if="shownOf(worktreeChats(w.cwd)) && !isCollapsed(`worktree:${w.cwd}`)"
                        :dom-id="`wt-${w.cwd}`"
                        what="chats"
                        :name="wtName(w)"
                        :level="2"
                        collapsible
                        @toggle="toggle(`worktree:${w.cwd}`, `wt-${w.cwd}-badge`)"
                      >
                        <ChatGroup
                          :chats="worktreeChats(w.cwd)"
                          :label="`${p.name}: ${wtName(w)}`"
                          :level-class="tree1"
                        />
                      </TreeBranch>
                    </li>
                  </TreeBranch>
                </li>
              </ul>
            </nav>
          </section>
        </template>
        <nav v-else aria-label="Agents and projects" class="flex flex-col items-center gap-2">
          <UTooltip text="New agent" :content="{ side: 'right' }">
            <UButton
              icon="i-lucide-plus"
              color="neutral"
              variant="ghost"
              aria-label="New agent"
              @click="openAgentForm()"
            />
          </UTooltip>
          <ul class="flex flex-col items-center gap-1">
            <li v-for="a in agents" :key="a.id">
              <UContextMenu :items="agentItems(a)">
                <UTooltip :text="a.name" :content="{ side: 'right' }">
                  <NuxtLink
                    :to="agentTo(a)"
                    :class="[railLink, agentActive(a) ? 'bg-primary/20 text-highlighted' : 'hover:bg-elevated']"
                    :aria-current="agentActive(a) ? 'page' : undefined"
                  >
                    <UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4 text-primary" aria-hidden="true" /><span
                      class="sr-only"
                      >{{ a.name }}</span
                    >
                  </NuxtLink>
                </UTooltip>
              </UContextMenu>
            </li>
          </ul>
          <UTooltip text="New project" :content="{ side: 'right' }">
            <UButton
              icon="i-lucide-plus"
              color="neutral"
              variant="ghost"
              aria-label="New project"
              @click="openProjectForm()"
            />
          </UTooltip>
          <ul class="flex flex-col items-center gap-1">
            <li v-for="p in projects" :key="p.path">
              <UContextMenu :items="projectItems(p)">
                <UTooltip :text="p.name" :content="{ side: 'right' }">
                  <NuxtLink
                    :to="projectTo(p)"
                    :class="[
                      railLink,
                      newIn('project', p.path) ? 'bg-primary/20 text-highlighted' : 'hover:bg-elevated',
                    ]"
                    :aria-current="newIn('project', p.path) ? 'page' : undefined"
                  >
                    <UIcon
                      :name="`i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`"
                      class="size-4 text-primary"
                      aria-hidden="true"
                    /><span class="sr-only">{{ p.name }}</span>
                  </NuxtLink>
                </UTooltip>
              </UContextMenu>
            </li>
          </ul>
        </nav>
      </template>
      <template #footer="{ collapsed }">
        <div class="flex w-full items-center gap-1" :class="collapsed && 'flex-col justify-center'">
          <UTooltip :text="muted ? 'Unmute sound' : 'Mute sound'" :content="{ side: collapsed ? 'right' : 'top' }">
            <UButton
              :icon="muted ? 'i-lucide-volume-x' : 'i-lucide-volume-2'"
              :color="muted ? 'error' : 'neutral'"
              variant="ghost"
              :aria-label="muted ? 'Unmute sound' : 'Mute sound'"
              :aria-pressed="muted"
              @click="muted = !muted"
            />
          </UTooltip>
          <UTooltip v-if="collapsed" text="Search (⌘K)" :content="{ side: 'right' }">
            <UButton
              icon="i-lucide-search"
              color="neutral"
              variant="ghost"
              aria-label="Search"
              @click="chatSearch = { label: 'Search', all: true }"
            />
          </UTooltip>
          <UButton
            v-else
            color="neutral"
            variant="soft"
            icon="i-lucide-search"
            aria-label="Search"
            class="min-w-0 flex-1 text-dimmed"
            @click="chatSearch = { label: 'Search', all: true }"
          >
            <span class="truncate">Search…</span>
            <span class="ms-auto flex shrink-0 items-center gap-0.5 pointer-coarse:hidden">
              <UKbd value="meta" class="bg-(--ui-bg-base)" />
              <UKbd value="k" class="bg-(--ui-bg-base)" />
            </span>
          </UButton>
          <UTooltip text="Settings" :content="{ side: collapsed ? 'right' : 'top' }">
            <UButton
              icon="i-lucide-settings"
              color="neutral"
              variant="ghost"
              aria-label="Settings"
              @click="useSettingsModal().open()"
            />
          </UTooltip>
        </div>
      </template>
    </UDashboardSidebar>
    <slot />
    <TrustDialog />
    <AddDialogs />
    <RowActionDialogs />
    <ChatSearch />
    <SettingsModal />
  </UDashboardGroup>
</template>
