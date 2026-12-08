<script setup lang="ts">
import type { ChatStatus, ChatSummary } from '#shared/types/chat'
import type { PianoStatus } from '#shared/types/project'

const { chats } = useChats()
useChatsPolling()
const { projects, refresh: refreshProjects } = useProjects()
const { chatItems, projectItems, openProjectForm } = useRowActions()
usePoll(refreshProjects, 15000)

const status = ref<PianoStatus>()
const loadStatus = async () => { status.value = await $fetch<PianoStatus>('/api/status').catch(() => undefined) }
usePoll(loadStatus, 15000)
const { muted, play } = useChime()
let prev = new Map<string, ChatStatus>()
watch(chats, (list) => {
  if (finished(prev, list).length) play()
  prev = new Map(list.map(c => [c.id, c.status]))
})
const pctClass = (p: number) => p > 90 ? 'text-error' : p > 70 ? 'text-warning' : ''
const fmt = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
const windows = computed(() => {
  const l = status.value?.limits
  if (!l) return []
  const now = Date.now()
  return [{ label: '5h', w: l.fiveHour }, { label: '7d', w: l.sevenDay }]
    .flatMap(({ label, w }) => w && w.resetsAt >= now ? [{ label, pct: Math.round(w.pct), resetsAt: w.resetsAt }] : [])
})
const limitsTip = computed(() => `Claude usage, as of ${fmt(status.value?.limits?.at ?? 0)}` + windows.value.map(w => `\n${w.label} resets ${fmt(w.resetsAt)}`).join(''))
const statusLabel = computed(() => status.value ? `pi ${status.value.pi.version || '?'}` : 'Status unavailable')
const repoPaths = computed(() => new Set(projects.value.flatMap(p => p.repos.map(r => r.path))))
const projectIds = computed(() => new Set(projects.value.map(p => p.id)))
const route = useRoute()
const openId = computed(() => route.path.startsWith('/chat/') ? String(route.params.id) : undefined)
// Server order (updatedAt desc) is kept in every list.
const bucket = computed(() => chats.value.filter(c => c.project ? !projectIds.value.has(c.project) : !c.repo || !repoPaths.value.has(c.repo)))
const projectChats = (id: string) => chats.value.filter(c => c.project === id)
const repoChats = (path: string) => chats.value.filter(c => c.repo === path)
const groups = computed(() => {
  const day = new Date().setHours(0, 0, 0, 0)
  const DAY = 86_400_000
  const out = [
    { label: 'Today', items: [] as ChatSummary[] },
    { label: 'Yesterday', items: [] as ChatSummary[] },
    { label: 'Previous 7 days', items: [] as ChatSummary[] },
    { label: 'Older', items: [] as ChatSummary[] },
  ]
  for (const c of visibleChats(bucket.value, openId.value).shown) {
    const g = c.updatedAt >= day ? 0 : c.updatedAt >= day - DAY ? 1 : c.updatedAt >= day - 7 * DAY ? 2 : 3
    out[g]!.items.push(c)
  }
  return out.filter(g => g.items.length)
})
const railChats = computed(() => groups.value.flatMap(g => g.items))
// Tree connectors from spk's voice member list (AppSidebar.vue); deeper level = darker.
const tree1 = 'relative before:pointer-events-none before:absolute before:top-0 before:-left-3 before:h-4 before:w-2.5 before:rounded-bl-md before:border-b-2 before:border-l-2 after:pointer-events-none after:absolute after:inset-y-0 after:-left-3 after:border-l-2 last:after:hidden before:border-(--ui-border-accented) after:border-(--ui-border-accented)'
const tree2 = 'relative before:pointer-events-none before:absolute before:top-0 before:-left-3 before:h-4 before:w-2.5 before:rounded-bl-md before:border-b-2 before:border-l-2 after:pointer-events-none after:absolute after:inset-y-0 after:-left-3 after:border-l-2 last:after:hidden before:border-(--ui-border) after:border-(--ui-border)'
const railLink = 'grid size-9 place-items-center rounded-md text-toned hover:bg-elevated'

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
      :ui="{ body: 'gap-2 px-2 pt-0', header: 'justify-center', content: 'bg-(--ui-bg-base)' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink to="/" class="flex w-full items-center justify-center gap-2 text-2xl font-bold text-primary" aria-label="piano">
          <UIcon name="i-lucide-piano" class="size-6 shrink-0" aria-hidden="true" /><span v-if="!collapsed">piano</span>
        </NuxtLink>
      </template>
      <template #default="{ collapsed }">
        <template v-if="!collapsed">
          <section aria-labelledby="chats-h" class="rounded-lg bg-(--ui-bg-panel) p-1">
            <div class="flex h-8 items-center justify-between ps-2">
              <h2 id="chats-h" class="flex items-center gap-1.5 text-sm font-semibold text-muted"><UIcon name="i-lucide-message-square" class="size-4" aria-hidden="true" />Chats</h2>
              <UTooltip text="New chat">
                <UButton to="/" icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New chat" />
              </UTooltip>
            </div>
            <nav aria-label="Chats" class="space-y-2 py-1">
              <p v-if="!bucket.length" class="px-2 text-sm text-muted">No chats yet</p>
              <div v-for="g in groups" :key="g.label">
                <h3 class="px-2 pb-1 text-xs font-medium text-muted">{{ g.label }}</h3>
                <ul>
                  <li v-for="c in g.items" :key="c.id"><ChatRow :chat="c" /></li>
                </ul>
              </div>
              <ul v-if="bucket.length"><ChatGroup :chats="bucket" label="Chats" level-class="" search-only /></ul>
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
                <li v-for="p in projects" :key="p.id">
                  <UContextMenu :items="projectItems(p)">
                    <div class="group relative">
                      <NuxtLink
                        :to="`/project/${p.id}`"
                        class="flex items-center gap-2 rounded-md py-1.5 pe-16 ps-2 text-sm text-toned hover:bg-elevated"
                        active-class="bg-primary/10 font-medium text-highlighted"
                      ><UIcon :name="`i-lucide-${p.icon ?? 'folder'}`" class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ p.name }}</span></NuxtLink>
                      <div class="absolute end-1 top-1/2 flex -translate-y-1/2 items-center">
                        <UTooltip :text="`New chat in ${p.name}`">
                          <UButton
                            :to="`/?project=${p.id}`" icon="i-lucide-plus" color="neutral" variant="ghost" size="xs" :aria-label="`New chat in ${p.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
                          />
                        </UTooltip>
                        <UDropdownMenu :items="projectItems(p)" :content="{ align: 'end' }">
                          <UButton
                            icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="xs" :aria-label="`Options for ${p.name}`"
                            class="lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:data-[state=open]:opacity-100"
                          />
                        </UDropdownMenu>
                      </div>
                    </div>
                  </UContextMenu>
                  <ul class="ml-7">
                    <ChatGroup :chats="projectChats(p.id)" :label="p.name" :level-class="tree1" />
                    <li v-for="r in p.repos" :key="r.path" :class="tree1">
                      <div class="group relative">
                        <NuxtLink
                          :to="`/?cwd=${encodeURIComponent(r.path)}`"
                          class="flex items-center gap-2 rounded-md py-1.5 pe-9 ps-2 text-sm text-muted hover:bg-elevated"
                        ><UIcon name="i-lucide-git-branch" class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ r.name }}</span></NuxtLink>
                        <UTooltip :text="`New chat in ${r.name}`">
                          <UButton
                            :to="`/?cwd=${encodeURIComponent(r.path)}`" icon="i-lucide-plus" color="neutral" variant="ghost" size="xs" :aria-label="`New chat in ${r.name}`"
                            class="absolute end-1 top-1/2 -translate-y-1/2 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
                          />
                        </UTooltip>
                      </div>
                      <ul class="ml-7">
                        <ChatGroup :chats="repoChats(r.path)" :label="r.name" :level-class="tree2" />
                      </ul>
                    </li>
                  </ul>
                </li>
              </ul>
            </nav>
          </section>
        </template>
        <nav v-else aria-label="Chats and projects" class="flex flex-col items-center gap-4">
          <UTooltip text="New chat" :content="{ side: 'right' }">
            <UButton to="/" icon="i-lucide-plus" color="neutral" variant="ghost" aria-label="New chat" />
          </UTooltip>
          <ul class="flex flex-col items-center gap-1">
            <li v-for="c in railChats" :key="c.id">
              <UContextMenu :items="chatItems(c)">
                <UTooltip :text="c.title || 'New chat'" :content="{ side: 'right' }">
                  <NuxtLink :to="`/chat/${c.id}`" :class="railLink" active-class="bg-primary/10 text-highlighted">
                    <span class="sr-only">{{ c.title || 'New chat' }}</span><ChatStatusDot :status="c.status" :icon="c.icon" />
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
                  <NuxtLink :to="`/project/${p.id}`" :class="railLink" active-class="bg-primary/10 text-highlighted">
                    <UIcon :name="`i-lucide-${p.icon ?? 'folder'}`" class="size-4" aria-hidden="true" /><span class="sr-only">{{ p.name }}</span>
                  </NuxtLink>
                </UTooltip>
              </UContextMenu>
            </li>
          </ul>
        </nav>
      </template>
      <template #footer="{ collapsed }">
        <div class="flex w-full items-center gap-2" :class="collapsed ? 'flex-col' : 'justify-start'">
          <UTooltip :text="collapsed ? `Toggle theme · ${statusLabel}` : 'Toggle theme'" :content="{ side: collapsed ? 'right' : 'top' }">
            <UColorModeButton color="neutral" variant="ghost" />
          </UTooltip>
          <UTooltip :text="muted ? 'Unmute sound' : 'Mute sound'" :content="{ side: collapsed ? 'right' : 'top' }">
            <UButton
              :icon="muted ? 'i-lucide-volume-x' : 'i-lucide-volume-2'" color="neutral" variant="ghost"
              :aria-label="muted ? 'Unmute sound' : 'Mute sound'" :aria-pressed="muted" @click="muted = !muted"
            />
          </UTooltip>
          <template v-if="windows.length">
            <UTooltip v-if="collapsed" :content="{ side: 'right' }">
              <UIcon name="i-lucide-gauge" class="size-4 text-muted" role="img" aria-label="Claude usage" />
              <template #content><span class="whitespace-pre-line">{{ limitsTip }}</span></template>
            </UTooltip>
            <UTooltip v-else>
              <span class="truncate text-xs tabular-nums text-muted">
                <template v-for="(w, i) in windows" :key="w.label"><template v-if="i"> · </template>{{ w.label }} <span :class="pctClass(w.pct)">{{ w.pct }}%</span></template>
              </span>
              <template #content><span class="whitespace-pre-line">{{ limitsTip }}</span></template>
            </UTooltip>
          </template>
          <span v-if="!collapsed" class="ml-auto truncate text-xs text-muted">{{ statusLabel }}</span>
        </div>
      </template>
    </UDashboardSidebar>
    <slot />
    <TrustDialog />
    <RowActionDialogs />
  </UDashboardGroup>
</template>
