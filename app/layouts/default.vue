<script setup lang="ts">
import type { ChatStatus, ChatSummary } from '#shared/types/chat'
import type { PianoStatus } from '#shared/types/project'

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
const { projectItems, openProjectForm, agentItems, openAgentForm } = useRowActions()
usePoll(refreshAgents, 15000)
usePoll(refreshProjects, 15000)
usePoll(refreshWorktrees, 15000)
usePoll(refreshGit, 15000)
onMounted(() => {
  void fetchGit()
})

const status = ref<PianoStatus>()
const loadStatus = async () => {
  status.value = await $fetch<PianoStatus>('/api/status').catch(() => undefined)
}
usePoll(loadStatus, 15000)
const { muted, play } = useChime()
const track = useTrack()
let prev = new Map<string, ChatStatus>()
watch(chats, (list) => {
  if (finished(prev, list).length) play()
  prev = new Map(list.map((c) => [c.id, c.status]))
})
const conn = useChatConn()
const connInfo = {
  ready: ['i-lucide-circle-check', 'pi ready'],
  idle: ['i-lucide-moon', 'pi idle – next message starts it'],
  connecting: ['i-lucide-loader-circle', 'Connecting…'],
} as const
const fmt = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
const windows = computed(() => {
  const l = status.value?.limits
  if (!l) return []
  const now = Date.now()
  return [
    { label: '5h', icon: 'i-lucide-clock', w: l.fiveHour },
    { label: '7d', icon: 'i-lucide-calendar', w: l.sevenDay },
  ].flatMap(({ label, icon, w }) =>
    w && w.resetsAt >= now
      ? [{ label, icon, left: Math.round(remaining(w.pct)), until: timeLeft(w.resetsAt, now), resetsAt: w.resetsAt }]
      : [],
  )
})
const limitsTip = computed(
  () =>
    `Claude usage, as of ${fmt(status.value?.limits?.at ?? 0)}` +
    windows.value
      .map((w) => `\n${w.label} ${w.left}% left (used ${100 - w.left}%), resets ${fmt(w.resetsAt)}`)
      .join(''),
)
const statusLabel = computed(() => (status.value ? `pi ${status.value.pi.version || '?'}` : 'Status unavailable'))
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
  const by = new Map<string, { cwd: string; branch: string; missing: boolean }>()
  for (const w of allWorktrees.value)
    if (w.project === path && !w.missing) by.set(w.cwd, { cwd: w.cwd, branch: w.branch, missing: !!w.missing })
  for (const c of chats.value)
    if (c.project === path && c.branch && c.cwd !== path && !by.has(c.cwd))
      by.set(c.cwd, { cwd: c.cwd, branch: c.branch, missing: !!c.missing })
  return [...by.values()]
}
const wtName = (w: { cwd: string }) => w.cwd.split('/').filter(Boolean).pop() || w.cwd
const wtTo = (cwd: string) => `/?worktree=${encodeURIComponent(cwd)}`
const { askCloseWorktree } = useChatMenu()
const worktreeItems = (w: { cwd: string; missing: boolean }) => {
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
          // Several chats are fine: the dialog offers "Trash all chats" (moving back needs a single chat).
          // Unmerged or dirty is fine too: the dialog warns and discards.
          {
            label: 'Close worktree…',
            icon: 'i-lucide-git-branch-minus',
            disabled: !list.length,
            onSelect: () => askCloseWorktree(list[0]!),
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
const live = (list: ChatSummary[]) => list.filter((c) => c.status !== 'idle')
// Running, waiting or unread chats hidden by a collapse, shown on the nearest visible row.
const projectLive = (path: string) => (isCollapsed(`project:${path}`) ? live(projectChats(path)) : [])
const worktreeLive = (cwd: string) => (isCollapsed(`worktree:${cwd}`) ? live(worktreeChats(cwd)) : [])
const agentLive = (a: { id: string }) => (isCollapsed(`agent:${a.id}`) ? live(agentChats(a)) : [])
const chatsBadge = (list: ChatSummary[], name: string) => {
  const n = shownOf(list)
  const blocked = list.filter((c) => c.status === 'blocked').length
  const running = list.filter((c) => c.status === 'running').length
  const note = [blocked && `${blocked} waiting`, running && `${running} running`].filter(Boolean).join(', ')
  return {
    n,
    status: blocked ? ('blocked' as const) : running ? ('running' as const) : undefined,
    tip: `${n} active ${n === 1 ? 'chat' : 'chats'}${note && ` (${note})`}`,
    label: `Show ${n} ${n === 1 ? 'chat' : 'chats'} of ${name}${note && `, ${note}`}`,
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
const railLink = 'grid size-9 place-items-center rounded-md text-toned hover:bg-elevated'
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
  <UDashboardGroup unit="px" :storage-options="{ maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' }">
    <UDashboardSidebar
      id="main"
      resizable
      collapsible
      :min-size="224"
      :max-size="480"
      :default-size="288"
      :collapsed-size="64"
      class="bg-(--ui-bg-base)"
      :ui="{ body: 'gap-2 px-2 pt-0', header: 'justify-center px-2', content: 'bg-(--ui-bg-base)' }"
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
            class="flex items-center justify-center gap-2 text-2xl font-bold text-primary"
            aria-label="piano"
          >
            <UIcon name="i-lucide-piano" class="size-6 shrink-0" aria-hidden="true" /><span>piano</span>
          </NuxtLink>
          <UDashboardSidebarCollapse
            color="neutral"
            variant="ghost"
            class="absolute end-0"
            @click="track('sidebar.collapse')"
          />
        </div>
      </template>
      <template #default="{ collapsed }">
        <template v-if="!collapsed">
          <section aria-labelledby="agents-h" class="rounded-lg bg-(--ui-bg-panel) p-1">
            <div class="flex h-8 items-center justify-between ps-2">
              <h2 id="agents-h" class="flex items-center gap-1.5 text-sm font-semibold text-muted">
                <UIcon name="i-lucide-bot" class="size-4" aria-hidden="true" />Agents
              </h2>
              <UTooltip text="New agent">
                <UButton
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="ghost"
                  aria-label="New agent"
                  @click="openAgentForm()"
                />
              </UTooltip>
            </div>
            <nav aria-label="Agents" class="py-1">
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
                        class="flex items-center gap-2 rounded-md py-1.5 ps-2 text-sm hover:bg-elevated"
                        :class="['pe-9', agentActive(a) ? 'bg-primary/10 font-medium text-highlighted' : 'text-toned']"
                        :aria-current="agentActive(a) ? 'page' : undefined"
                        ><UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4 shrink-0" aria-hidden="true" /><span
                          class="truncate"
                          >{{ a.name }}</span
                        >
                        <TreeBadge
                          v-if="isCollapsed(`agent:${a.id}`) && chatsBadge(agentChats(a), a.name).n"
                          :id="`ag-${a.id}-badge`"
                          icon="i-lucide-message-square"
                          :count="chatsBadge(agentChats(a), a.name).n"
                          :tip="chatsBadge(agentChats(a), a.name).tip"
                          :label="chatsBadge(agentChats(a), a.name).label"
                          @click.stop.prevent="toggle(`agent:${a.id}`, `ag-${a.id}-strip`)"
                        />
                        <ChatBadge v-for="c in agentLive(a)" :key="c.id" :chat="c" />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="agentItems(a)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :aria-label="`Options for ${a.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="agentChats(a).length && !isCollapsed(`agent:${a.id}`)"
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
          <section aria-labelledby="projects-h" class="rounded-lg bg-(--ui-bg-panel) p-1">
            <div class="flex h-8 items-center justify-between ps-2">
              <h2 id="projects-h" class="flex items-center gap-1.5 text-sm font-semibold text-muted">
                <UIcon name="i-lucide-folder" class="size-4" aria-hidden="true" />Projects
              </h2>
              <UTooltip text="New project">
                <UButton
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="ghost"
                  aria-label="New project"
                  @click="openProjectForm()"
                />
              </UTooltip>
            </div>
            <nav aria-label="Projects" class="py-1">
              <p v-if="!projects.length" class="px-2 text-sm text-muted">No projects yet</p>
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
                        class="flex items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm hover:bg-elevated"
                        :class="newIn('project', p.path) ? 'bg-primary/10 font-medium text-highlighted' : 'text-toned'"
                        :aria-current="newIn('project', p.path) ? 'page' : undefined"
                        ><UIcon
                          :name="`i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`"
                          class="size-4 shrink-0"
                          :class="(projectChats(p.path).length || worktreesOf(p.path).length) && 'cursor-pointer'"
                          aria-hidden="true"
                          @click="
                            (e: MouseEvent) => {
                              // mouse shortcut for the strip/badge, which stay the keyboard path
                              if (!projectChats(p.path).length && !worktreesOf(p.path).length) return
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
                          icon="i-lucide-message-square"
                          :count="projectBadge(p).n"
                          :tip="projectBadge(p).tip"
                          :label="projectBadge(p).label"
                          @click.stop.prevent="toggle(`project:${p.path}`, `pr-${p.path}-strip`)"
                        />
                        <ChatBadge v-for="c in projectLive(p.path)" :key="c.id" :chat="c" />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="projectItems(p)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :aria-label="`Options for ${p.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="
                      (projectChats(p.path).length || worktreesOf(p.path).length) && !isCollapsed(`project:${p.path}`)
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
                            class="flex items-center gap-2 rounded-md py-1.5 ps-2 text-sm hover:bg-elevated"
                            :class="[
                              'pe-9',
                              newIn('worktree', w.cwd) ? 'bg-primary/10 font-medium text-highlighted' : 'text-toned',
                            ]"
                            :aria-current="newIn('worktree', w.cwd) ? 'page' : undefined"
                            ><UIcon name="i-lucide-git-branch" class="size-4 shrink-0" aria-hidden="true" /><span
                              class="truncate"
                              >{{ wtName(w) }}</span
                            >
                            <GitStat :branch="w.branch" :stat="gitStats[w.cwd]" :cwd="w.cwd" />
                            <TreeBadge
                              v-if="isCollapsed(`worktree:${w.cwd}`) && chatsBadge(worktreeChats(w.cwd), wtName(w)).n"
                              :id="`wt-${w.cwd}-badge`"
                              icon="i-lucide-message-square"
                              :count="chatsBadge(worktreeChats(w.cwd), wtName(w)).n"
                              :tip="chatsBadge(worktreeChats(w.cwd), wtName(w)).tip"
                              :label="chatsBadge(worktreeChats(w.cwd), wtName(w)).label"
                              @click.stop.prevent="toggle(`worktree:${w.cwd}`, `wt-${w.cwd}-strip`)"
                            />
                            <ChatBadge v-for="c in worktreeLive(w.cwd)" :key="c.id" :chat="c" />
                          </NuxtLink>
                          <div v-else class="flex items-center gap-2 rounded-md py-1.5 ps-2 pe-9 text-sm text-dimmed">
                            <UIcon name="i-lucide-git-branch-minus" class="size-4 shrink-0" aria-hidden="true" /><span
                              class="truncate"
                              >{{ wtName(w) }}</span
                            >
                            <UPopover v-if="worktreeChats(w.cwd).length" :content="{ side: 'right', align: 'start' }">
                              <button
                                type="button"
                                :aria-label="`branch ${wtName(w)}, worktree removed`"
                                class="inline-flex h-5 shrink-0 cursor-pointer items-center rounded-md bg-(--ui-bg-base) px-1.5 text-xs text-dimmed"
                              >
                                removed
                              </button>
                              <template #content>
                                <div class="flex max-w-xs flex-col gap-2 p-3 text-sm">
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
                              icon="i-lucide-message-square"
                              :count="chatsBadge(worktreeChats(w.cwd), wtName(w)).n"
                              :tip="chatsBadge(worktreeChats(w.cwd), wtName(w)).tip"
                              :label="chatsBadge(worktreeChats(w.cwd), wtName(w)).label"
                              @click.stop.prevent="toggle(`worktree:${w.cwd}`, `wt-${w.cwd}-strip`)"
                            />
                            <ChatBadge v-for="c in worktreeLive(w.cwd)" :key="c.id" :chat="c" />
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
                        v-if="worktreeChats(w.cwd).length && !isCollapsed(`worktree:${w.cwd}`)"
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
        <nav v-else aria-label="Agents and projects" class="flex flex-col items-center gap-4">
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
                    :class="[railLink, agentActive(a) && 'bg-primary/10 text-highlighted']"
                    :aria-current="agentActive(a) ? 'page' : undefined"
                  >
                    <UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4" aria-hidden="true" /><span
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
                    :class="[railLink, newIn('project', p.path) && 'bg-primary/10 text-highlighted']"
                    :aria-current="newIn('project', p.path) ? 'page' : undefined"
                  >
                    <UIcon
                      :name="`i-lucide-${p.icon ?? (p.git ? 'git-branch' : 'folder')}`"
                      class="size-4"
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
        <div class="w-full items-center gap-2" :class="collapsed ? 'flex flex-col' : 'grid grid-cols-[auto_1fr_auto]'">
          <UTooltip :text="muted ? 'Unmute sound' : 'Mute sound'" :content="{ side: collapsed ? 'right' : 'top' }">
            <UButton
              :icon="muted ? 'i-lucide-volume-x' : 'i-lucide-volume-2'"
              :color="muted ? 'error' : 'neutral'"
              variant="ghost"
              :aria-label="muted ? 'Unmute sound' : 'Mute sound'"
              :aria-pressed="muted"
              @click="
                muted = !muted;
                track('sound.mute')
              "
            />
          </UTooltip>
          <div v-if="windows.length || !collapsed" class="flex justify-center">
            <template v-if="windows.length">
              <UTooltip v-if="collapsed" :content="{ side: 'right' }">
                <UIcon name="i-lucide-gauge" class="size-4 text-muted" role="img" aria-label="Claude usage" />
                <template #content><span class="whitespace-pre-line">{{ limitsTip }}</span></template>
              </UTooltip>
              <UTooltip v-else>
                <span class="flex min-w-0 items-center gap-2 text-xs tabular-nums text-muted">
                  <span
                    v-for="w in windows"
                    :key="w.label"
                    class="flex items-center gap-1"
                    :aria-label="`${w.label}: ${w.left}% left, resets in ${w.until}`"
                  >
                    <UIcon :name="w.icon" class="size-5 shrink-0" aria-hidden="true" />
                    <span class="flex min-w-20 flex-col gap-0.5 text-center">
                      <span class="whitespace-nowrap" aria-hidden="true">{{ w.until }} · {{ w.left }}%</span>
                      <UProgress
                        :model-value="w.left"
                        size="xs"
                        :color="remainingColor(w.left)"
                        :aria-label="`${w.label} remaining`"
                        :ui="{ base: 'bg-accented' }"
                      />
                    </span>
                  </span>
                </span>
                <template #content><span class="whitespace-pre-line">{{ limitsTip }}</span></template>
              </UTooltip>
            </template>
          </div>
          <div class="flex items-center gap-1">
            <UTooltip
              v-if="conn"
              :text="collapsed ? `${connInfo[conn][1]} · ${statusLabel}` : connInfo[conn][1]"
              :content="{ side: collapsed ? 'right' : 'top' }"
            >
              <UIcon
                :name="connInfo[conn][0]"
                class="size-4 text-muted"
                :class="conn === 'connecting' && 'animate-spin motion-reduce:animate-none'"
                role="status"
                :aria-label="connInfo[conn][1]"
              />
            </UTooltip>
            <span v-if="!collapsed" class="truncate text-xs text-muted">{{ statusLabel }}</span>
            <UTooltip text="Usage" :content="{ side: collapsed ? 'right' : 'top' }">
              <UButton
                to="/usage"
                icon="i-lucide-chart-no-axes-column"
                color="neutral"
                variant="ghost"
                aria-label="Usage"
              />
            </UTooltip>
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
        </div>
      </template>
    </UDashboardSidebar>
    <slot />
    <TrustDialog />
    <AddDialogs />
    <RowActionDialogs />
    <SettingsModal />
  </UDashboardGroup>
</template>
