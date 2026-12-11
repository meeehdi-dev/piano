<script setup lang="ts">
import type { ChatStatus, ChatSummary } from '#shared/types/chat'
import type { PianoStatus } from '#shared/types/project'

const { chats } = useChats()
const nuxtApp = useNuxtApp()
useChatsPolling()
const { projects, refresh: refreshProjects, gitStats, refreshGit, fetchGit, reorder: reorderProjects, reorderRepos } = useProjects()
const { attrs: dragAttrs, bar } = useDragSort()
const agentKeys = computed(() => agents.value.map(a => a.id))
const projectKeys = computed(() => projects.value.map(p => p.id))
const { agents, refresh: refreshAgents, reorder: reorderAgents } = useAgents()
const { projectItems, repoItems, openProjectForm, agentItems, openAgentForm } = useRowActions()
usePoll(refreshAgents, 15000)
usePoll(refreshProjects, 15000)
usePoll(refreshGit, 15000)
onMounted(() => { void fetchGit() })

const status = ref<PianoStatus>()
const loadStatus = async () => { status.value = await $fetch<PianoStatus>('/api/status').catch(() => undefined) }
usePoll(loadStatus, 15000)
const { muted, play } = useChime()
const track = useTrack()
let prev = new Map<string, ChatStatus>()
watch(chats, (list) => {
  if (finished(prev, list).length) play()
  prev = new Map(list.map(c => [c.id, c.status]))
})
const conn = useChatConn()
const connInfo = { ready: ['i-lucide-circle-check', 'pi ready'], idle: ['i-lucide-moon', 'pi idle – next message starts it'], connecting: ['i-lucide-loader-circle', 'Connecting…'] } as const
const fmt = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
const windows = computed(() => {
  const l = status.value?.limits
  if (!l) return []
  const now = Date.now()
  return [{ label: '5h', icon: 'i-lucide-clock', w: l.fiveHour }, { label: '7d', icon: 'i-lucide-calendar', w: l.sevenDay }]
    .flatMap(({ label, icon, w }) => w && w.resetsAt >= now ? [{ label, icon, left: Math.round(remaining(w.pct)), until: timeLeft(w.resetsAt, now), resetsAt: w.resetsAt }] : [])
})
const limitsTip = computed(() => `Claude usage, as of ${fmt(status.value?.limits?.at ?? 0)}` + windows.value.map(w => `\n${w.label} ${w.left}% left (used ${100 - w.left}%), resets ${fmt(w.resetsAt)}`).join(''))
const statusLabel = computed(() => status.value ? `pi ${status.value.pi.version || '?'}` : 'Status unavailable')
const route = useRoute()
const newIn = (k: 'cwd' | 'project' | 'agent', v: string) => route.path === '/' && route.query[k] === v
const agentTo = (a: { id: string }) => `/?agent=${a.id}`
// `/` with no target opens a new chat in the first agent.
const agentActive = (a: { id: string }) => newIn('agent', a.id) || (route.path === '/' && !Object.keys(route.query).length && agents.value[0]?.id === a.id)
// Server order (manual, new chats on top) is kept in every list. Leftover chats (deleted agents/projects, repos no longer in a project) are not listed.
const agentChats = (a: { id: string }) => chats.value.filter(c => c.agent === a.id)
const projectChats = (id: string) => chats.value.filter(c => c.project === id)
const repoChats = (path: string) => chats.value.filter(c => c.repo === path)
// Tree connectors from spk's voice member list (AppSidebar.vue); deeper level = darker.
const treeBase = 'relative before:pointer-events-none before:absolute before:top-0 before:-left-3 before:h-4 before:w-2.5 before:rounded-bl-md before:border-b-2 before:border-l-2 before:border-(--tree) after:pointer-events-none after:absolute after:inset-y-0 after:-left-3 after:border-l-2 after:border-(--tree)'
const tree1 = `${treeBase} last:after:hidden`
const tree1cont = treeBase // project chats followed by repos: the line runs on
const tree2 = tree1
const { isCollapsed, toggle, expand } = useTreeCollapse()
const openId = computed(() => route.path.startsWith('/chat/') ? String(route.params.id) : undefined)
const shownOf = (list: ChatSummary[]) => visibleChats(list, openId.value).shown.length
const live = (list: ChatSummary[]) => list.filter(c => c.status !== 'idle')
// Running, waiting or unread chats hidden by a collapse, shown on the nearest visible row (the project row also covers its collapsed repos branch).
const projectLive = (p: { id: string, repos: { path: string }[] }) => live([
  ...(isCollapsed(`project:${p.id}`) ? projectChats(p.id) : []),
  ...(isCollapsed(`repos:${p.id}`) ? p.repos.flatMap(r => repoChats(r.path)) : []),
])
const repoLive = (path: string) => isCollapsed(`repo:${path}`) ? live(repoChats(path)) : []
const agentLive = (a: { id: string }) => isCollapsed(`agent:${a.id}`) ? live(agentChats(a)) : []
const chatsBadge = (list: ChatSummary[], name: string) => {
  const shown = shownOf(list)
  // No active chat: count them all (the branch only held the "more chats" search).
  const n = shown || list.length
  const what = shown ? 'active ' : ''
  const blocked = list.filter(c => c.status === 'blocked').length
  const running = list.filter(c => c.status === 'running').length
  const note = [blocked && `${blocked} waiting`, running && `${running} running`].filter(Boolean).join(', ')
  return {
    n, status: blocked ? 'blocked' as const : running ? 'running' as const : undefined,
    tip: `${n} ${what}${n === 1 ? 'chat' : 'chats'}${note && ` (${note})`}`,
    label: `Show ${n} ${n === 1 ? 'chat' : 'chats'} of ${name}${note && `, ${note}`}`,
  }
}
// A collapsed branch holding the open chat opens again (only when the open chat or its place changes, so collapsing it by hand sticks).
const openChat = computed(() => chats.value.find(x => x.id === openId.value))
const logoTo = computed(() => openChat.value ? newChatPath(openChat.value) : '/')
const openKeys = computed(() => {
  const c = chats.value.find(x => x.id === openId.value)
  return c ? chatKeys(c, projects.value).join('\n') : ''
})
watch(openKeys, k => k && expand(k.split('\n')), { immediate: true })
const railLink = 'grid size-9 place-items-center rounded-md text-toned hover:bg-elevated'
// Nuxt UI saves the width while dragging; a drop that collapses restores the width from drag start
// (synced to the sidebar's own cookie ref via Nuxt's BroadcastChannel).
const sidebarCookie = useCookie<{ size: number, collapsed: boolean } | undefined>('dashboard-sidebar-main', { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax' })
const onResizeStart = (e: MouseEvent | TouchEvent, start: (e: any) => void) => {
  const size = sidebarCookie.value?.size
  start(e)
  const ends = e.type === 'mousedown' ? ['mouseup'] : ['touchend', 'touchcancel']
  const end = () => {
    ends.forEach(t => document.removeEventListener(t, end))
    if (size && document.getElementById('dashboard-sidebar-main')?.dataset.collapsed === 'true') sidebarCookie.value = { size, collapsed: true }
  }
  ends.forEach(t => document.addEventListener(t, end))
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
          aria-controls="dashboard-sidebar-main" data-slot="handle" :class="ui.handle()"
          @mousedown="onResizeStart($event, onMouseDown)" @touchstart="onResizeStart($event, onTouchStart)" @dblclick="onDoubleClick"
        />
      </template>
      <template #header="{ collapsed }">
        <!-- Same hook as UDashboardSidebarCollapse: keeps the stored width (slot `collapse(false)` resets it to default). -->
        <button
          v-if="collapsed" type="button" aria-label="Expand sidebar"
          class="group grid size-9 place-items-center rounded-md text-primary hover:bg-elevated" @click="nuxtApp.hooks.callHook('dashboard:sidebar:collapse', false)"
        >
          <UIcon name="i-lucide-piano" class="size-6 group-hover:hidden group-focus-visible:hidden" aria-hidden="true" />
          <UIcon name="i-lucide-panel-left-open" class="hidden size-5 text-toned group-hover:block group-focus-visible:block" aria-hidden="true" />
        </button>
        <div v-else class="relative flex w-full items-center justify-center">
          <NuxtLink :to="logoTo" class="flex items-center justify-center gap-2 text-2xl font-bold text-primary" aria-label="piano">
            <UIcon name="i-lucide-piano" class="size-6 shrink-0" aria-hidden="true" /><span>piano</span>
          </NuxtLink>
          <UDashboardSidebarCollapse color="neutral" variant="ghost" class="absolute end-0" @click="track('sidebar.collapse')" />
        </div>
      </template>
      <template #default="{ collapsed }">
        <template v-if="!collapsed">
          <section aria-labelledby="agents-h" class="rounded-lg bg-(--ui-bg-panel) p-1">
            <div class="flex h-8 items-center justify-between ps-2">
              <h2 id="agents-h" class="flex items-center gap-1.5 text-sm font-semibold text-muted"><UIcon name="i-lucide-bot" class="size-4" aria-hidden="true" />Agents</h2>
              <UTooltip text="New agent">
                <UButton icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New agent" @click="openAgentForm()" />
              </UTooltip>
            </div>
            <nav aria-label="Agents" class="py-1">
              <ul>
                <li v-for="a in agents" :key="a.id" class="relative" v-bind="dragAttrs('agents', a.id, agentKeys, reorderAgents)">
                  <DropBar :at="bar('agents', a.id)" />
                  <UContextMenu :items="agentItems(a)">
                    <div class="group relative">
                      <NuxtLink
                        :to="agentTo(a)"
                        class="flex items-center gap-2 rounded-md py-1.5 ps-2 text-sm hover:bg-elevated" :class="['pe-9', agentActive(a) ? 'bg-primary/10 font-medium text-highlighted' : 'text-toned']"
                        :aria-current="agentActive(a) ? 'page' : undefined"
                      ><UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ a.name }}</span>
                        <TreeBadge
                          v-if="isCollapsed(`agent:${a.id}`) && agentChats(a).length" :id="`ag-${a.id}-badge`" icon="i-lucide-message-square"
                          :count="chatsBadge(agentChats(a), a.name).n" :tip="chatsBadge(agentChats(a), a.name).tip" :label="chatsBadge(agentChats(a), a.name).label"
                          @click.stop.prevent="toggle(`agent:${a.id}`, `ag-${a.id}-strip`)"
                        />
                        <ChatBadge v-for="c in agentLive(a)" :key="c.id" :chat="c" />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="agentItems(a)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${a.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="agentChats(a).length && !isCollapsed(`agent:${a.id}`)" :dom-id="`ag-${a.id}`" what="chats" :name="a.name" :level="1"
                    collapsible @toggle="toggle(`agent:${a.id}`, `ag-${a.id}-badge`)"
                  >
                    <ChatGroup :chats="agentChats(a)" :label="a.name" :level-class="tree1" />
                  </TreeBranch>
                </li>
              </ul>
            </nav>
          </section>
          <section aria-labelledby="projects-h" class="rounded-lg bg-(--ui-bg-panel) p-1">
            <div class="flex h-8 items-center justify-between ps-2">
              <h2 id="projects-h" class="flex items-center gap-1.5 text-sm font-semibold text-muted"><UIcon name="i-lucide-folder" class="size-4" aria-hidden="true" />Projects</h2>
              <UTooltip text="New project">
                <UButton icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New project" @click="openProjectForm()" />
              </UTooltip>
            </div>
            <nav aria-label="Projects" class="py-1">
              <p v-if="!projects.length" class="px-2 text-sm text-muted">No projects yet</p>
              <ul>
                <li v-for="p in projects" :key="p.id" class="relative" v-bind="dragAttrs('projects', p.id, projectKeys, reorderProjects)">
                  <DropBar :at="bar('projects', p.id)" />
                  <UContextMenu :items="projectItems(p)">
                    <div class="group relative">
                      <NuxtLink
                        :to="`/?project=${p.id}`"
                        class="flex items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm hover:bg-elevated"
                        :class="newIn('project', p.id) ? 'bg-primary/10 font-medium text-highlighted' : 'text-toned'"
                        :aria-current="newIn('project', p.id) ? 'page' : undefined"
                      ><UIcon :name="`i-lucide-${p.icon ?? 'folder'}`" class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ p.name }}</span>
                        <TreeBadge
                          v-if="isCollapsed(`project:${p.id}`) && projectChats(p.id).length" :id="`pr-${p.id}-badge`" icon="i-lucide-message-square"
                          :count="chatsBadge(projectChats(p.id), p.name).n" :tip="chatsBadge(projectChats(p.id), p.name).tip" :label="chatsBadge(projectChats(p.id), p.name).label"
                          @click.stop.prevent="toggle(`project:${p.id}`, `pr-${p.id}-strip`)"
                        />
                        <TreeBadge
                          v-if="isCollapsed(`repos:${p.id}`) && p.repos.length" :id="`rs-${p.id}-badge`" icon="i-lucide-git-branch"
                          :count="p.repos.length" :tip="`${p.repos.length} ${p.repos.length === 1 ? 'repo' : 'repos'}`" :label="`Show ${p.repos.length} ${p.repos.length === 1 ? 'repo' : 'repos'} of ${p.name}`"
                          @click.stop.prevent="toggle(`repos:${p.id}`, `rs-${p.id}-strip`)"
                        />
                        <ChatBadge v-for="c in projectLive(p)" :key="c.id" :chat="c" />
                      </NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UDropdownMenu :items="projectItems(p)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${p.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <TreeBranch
                    v-if="projectChats(p.id).length && !isCollapsed(`project:${p.id}`)" :dom-id="`pr-${p.id}`" what="chats" :name="p.name" :level="1"
                    collapsible @toggle="toggle(`project:${p.id}`, `pr-${p.id}-badge`)"
                  >
                    <ChatGroup :chats="projectChats(p.id)" :label="p.name" :level-class="p.repos.length && !isCollapsed(`repos:${p.id}`) ? tree1cont : tree1" />
                  </TreeBranch>
                  <TreeBranch v-if="p.repos.length && !isCollapsed(`repos:${p.id}`)" :dom-id="`rs-${p.id}`" what="repos" :name="p.name" :level="1" collapsible @toggle="toggle(`repos:${p.id}`, `rs-${p.id}-badge`)">
                    <li v-for="(r, i) in p.repos" :key="r.path" :class="tree1" v-bind="dragAttrs(`repos:${p.id}`, r.path, p.repos.map(x => x.path), k => reorderRepos(p.id, k))">
                      <DropBar :at="bar(`repos:${p.id}`, r.path)" />
                      <UContextMenu :items="repoItems(p, r.path)">
                      <div class="group relative flex items-center">
                        <NuxtLink
                          :to="`/?cwd=${encodeURIComponent(r.path)}`"
                          class="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm hover:bg-elevated"
                          :class="newIn('cwd', r.path) ? 'bg-primary/10 font-medium text-highlighted' : 'text-muted'"
                          :aria-current="newIn('cwd', r.path) ? 'page' : undefined"
                          ><UIcon name="i-lucide-git-branch" class="size-4 shrink-0" aria-hidden="true" /><span class="min-w-0 truncate">{{ r.name }}</span>
                          <GitStat :branch="gitStats[r.path]?.branch" :stat="gitStats[r.path]" :cwd="r.path" />
                        <TreeBadge
                          v-if="isCollapsed(`repo:${r.path}`) && repoChats(r.path).length" :id="`rp-${p.id}-${i}-badge`" icon="i-lucide-message-square"
                          :count="chatsBadge(repoChats(r.path), r.name).n" :tip="chatsBadge(repoChats(r.path), r.name).tip" :label="chatsBadge(repoChats(r.path), r.name).label"
                          @click.stop.prevent="toggle(`repo:${r.path}`, `rp-${p.id}-${i}-strip`)"
                        />
                        <ChatBadge v-for="c in repoLive(r.path)" :key="c.id" :chat="c" />
                        </NuxtLink>
                        <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                          <UDropdownMenu :items="repoItems(p, r.path)" :content="{ align: 'end' }">
                            <UButton
                              icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${r.name}`"
                              class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                            />
                          </UDropdownMenu>
                        </div>
                      </div>
                      </UContextMenu>
                      <TreeBranch
                        v-if="repoChats(r.path).length && !isCollapsed(`repo:${r.path}`)" :dom-id="`rp-${p.id}-${i}`" what="chats" :name="r.name" :level="2"
                        collapsible @toggle="toggle(`repo:${r.path}`, `rp-${p.id}-${i}-badge`)"
                      >
                        <ChatGroup :chats="repoChats(r.path)" :label="r.name" :level-class="tree2" />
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
            <UButton icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New agent" @click="openAgentForm()" />
          </UTooltip>
          <ul class="flex flex-col items-center gap-1">
            <li v-for="a in agents" :key="a.id">
              <UContextMenu :items="agentItems(a)">
                <UTooltip :text="a.name" :content="{ side: 'right' }">
                  <NuxtLink :to="agentTo(a)" :class="[railLink, agentActive(a) && 'bg-primary/10 text-highlighted']" :aria-current="agentActive(a) ? 'page' : undefined">
                    <UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4" aria-hidden="true" /><span class="sr-only">{{ a.name }}</span>
                  </NuxtLink>
                </UTooltip>
              </UContextMenu>
            </li>
          </ul>
          <UTooltip text="New project" :content="{ side: 'right' }">
            <UButton icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New project" @click="openProjectForm()" />
          </UTooltip>
          <ul class="flex flex-col items-center gap-1">
            <li v-for="p in projects" :key="p.id">
              <UContextMenu :items="projectItems(p)">
                <UTooltip :text="p.name" :content="{ side: 'right' }">
                  <NuxtLink :to="`/?project=${p.id}`" :class="[railLink, (newIn('project', p.id)) && 'bg-primary/10 text-highlighted']" :aria-current="newIn('project', p.id) ? 'page' : undefined">
                    <UIcon :name="`i-lucide-${p.icon ?? 'folder'}`" class="size-4" aria-hidden="true" /><span class="sr-only">{{ p.name }}</span>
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
              :icon="muted ? 'i-lucide-volume-x' : 'i-lucide-volume-2'" :color="muted ? 'error' : 'neutral'" variant="ghost"
              :aria-label="muted ? 'Unmute sound' : 'Mute sound'" :aria-pressed="muted" @click="muted = !muted; track('sound.mute')"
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
                  <span v-for="w in windows" :key="w.label" class="flex items-center gap-1" :aria-label="`${w.label}: ${w.left}% left, resets in ${w.until}`">
                    <UIcon :name="w.icon" class="size-5 shrink-0" aria-hidden="true" />
                    <span class="flex min-w-20 flex-col gap-0.5 text-center">
                      <span class="whitespace-nowrap" aria-hidden="true">{{ w.until }} · {{ w.left }}%</span>
                      <UProgress :model-value="w.left" size="xs" :color="remainingColor(w.left)" :aria-label="`${w.label} remaining`" :ui="{ base: 'bg-accented' }" />
                    </span>
                  </span>
                </span>
                <template #content><span class="whitespace-pre-line">{{ limitsTip }}</span></template>
              </UTooltip>
            </template>
          </div>
          <div class="flex items-center gap-1">
            <UTooltip v-if="conn" :text="collapsed ? `${connInfo[conn][1]} · ${statusLabel}` : connInfo[conn][1]" :content="{ side: collapsed ? 'right' : 'top' }">
              <UIcon
                :name="connInfo[conn][0]" class="size-4 text-muted" :class="conn === 'connecting' && 'animate-spin motion-reduce:animate-none'"
                role="status" :aria-label="connInfo[conn][1]"
              />
            </UTooltip>
            <span v-if="!collapsed" class="truncate text-xs text-muted">{{ statusLabel }}</span>
            <UTooltip text="Usage" :content="{ side: collapsed ? 'right' : 'top' }">
              <UButton to="/usage" icon="i-lucide-chart-no-axes-column" color="neutral" variant="ghost" aria-label="Usage" />
            </UTooltip>
          </div>
        </div>
      </template>
    </UDashboardSidebar>
    <slot />
    <TrustDialog />
    <RowActionDialogs />
  </UDashboardGroup>
</template>
