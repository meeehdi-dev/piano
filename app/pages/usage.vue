<script setup lang="ts">
interface Row {
  id: string
  label: string
  d7: number
  d30: number
  all: number
  lastDay: string | null
  lastAt: number | null
  never: boolean
}
interface Tool {
  tool: string
  d7: number
  d30: number
  all: number
  errorRate: number
  lastAt: number | null
  viaSubagent: number
  outcomes: Record<string, number>
}
interface Report {
  routes: Row[]
  ui: Row[]
  tools: Tool[]
}

useHead({ title: 'Usage · piano' })
const { data, pending, error, refresh } = useFetch<Report>('/api/usage', { server: false, lazy: true })

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const ago = (ms: number) => {
  const diff = ms - Date.now()
  if (diff > -60_000) return 'just now'
  if (diff > -3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute')
  if (diff > -86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour')
  const d = Math.round(diff / 86_400_000)
  return Math.abs(d) < 30
    ? rtf.format(d, 'day')
    : Math.abs(d) < 365
      ? rtf.format(Math.round(d / 30), 'month')
      : rtf.format(Math.round(d / 365), 'year')
}
// Rows counted before `last_at` existed only have a day.
const lastMs = (r: Row) => r.lastAt ?? (r.lastDay ? new Date(`${r.lastDay}T12:00:00`).getTime() : 0)
const last = (r: Row) => (r.never ? '–' : ago(lastMs(r)))
const pct = (n: number) => `${Math.round(n * 100)}%`
// Last used first; never-used (0) last.
const byUse = (rows: Row[]) => [...rows].sort((a, b) => lastMs(b) - lastMs(a) || b.all - a.all)
// Last used first (epoch ms); unused piano tools (lastAt null) end up last.
const tools = computed(() => [...(data.value?.tools ?? [])].sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)))
const th = 'px-3 py-2 text-right text-xs font-normal text-muted'
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Usage" :toggle="{ color: 'neutral', variant: 'ghost' }">
        <template #leading
          ><UIcon name="i-lucide-chart-no-axes-column" class="size-5 shrink-0 text-toned" aria-hidden="true"
        /></template>
        <template #right
          ><UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            aria-label="Refresh"
            :loading="pending"
            @click="refresh()"
        /></template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div v-if="error" class="text-sm text-error" role="alert">Could not load usage.</div>
      <div v-else-if="!data" class="flex items-center gap-2 text-sm text-muted" role="status">
        <UIcon
          name="i-lucide-loader-circle"
          class="size-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        Scanning sessions… the first load can take several seconds.
      </div>
      <div v-else class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <section>
          <h2 class="mb-2 text-sm font-semibold">pi tools</h2>
          <div class="overflow-hidden rounded-lg bg-(--ui-bg-base)">
            <table class="w-full table-fixed text-sm tabular-nums">
              <thead>
                <tr>
                  <th scope="col" :class="th" class="!text-left">Tool</th>
                  <th scope="col" :class="th" class="w-12 sm:w-16">7d</th>
                  <th scope="col" :class="th" class="w-12 sm:w-16">30d</th>
                  <th scope="col" :class="th" class="w-14 sm:w-16">All</th>
                  <th scope="col" :class="th" class="hidden w-28 sm:table-cell">Last used</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in tools" :key="t.tool" :class="!t.all && 'text-muted'">
                  <th scope="row" class="px-3 py-2 text-left font-normal align-top">
                    <span class="block truncate font-mono">{{ t.tool }}</span>
                    <span v-if="t.all" class="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
                      <span class="sm:hidden">{{ t.lastAt ? ago(t.lastAt) : '–' }} ·</span>
                      <span :class="t.errorRate > 0 && 'text-error'">{{ pct(t.errorRate) }} errors</span>
                      <span>· {{ pct(t.viaSubagent / t.all) }} via subagent</span>
                      <UBadge
                        v-for="(n, o) in t.outcomes"
                        :key="o"
                        :label="`${o} ${n}`"
                        color="neutral"
                        variant="soft"
                        size="sm"
                      />
                    </span>
                  </th>
                  <template v-if="t.all">
                    <td class="px-3 py-2 text-right align-top">{{ t.d7 }}</td>
                    <td class="px-3 py-2 text-right align-top">{{ t.d30 }}</td>
                    <td class="px-3 py-2 text-right align-top">{{ t.all }}</td>
                    <td class="hidden px-3 py-2 text-right align-top text-muted sm:table-cell">
                      {{ t.lastAt ? ago(t.lastAt) : '–' }}
                    </td>
                  </template>
                  <td v-else colspan="4" class="px-3 py-2 text-right align-top">
                    <UBadge label="never" color="neutral" variant="soft" size="sm" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section
          v-for="g in [
            { name: 'Server features', rows: data.routes },
            { name: 'UI features', rows: data.ui },
          ]"
          :key="g.name"
        >
          <h2 class="mb-2 text-sm font-semibold">{{ g.name }}</h2>
          <div class="overflow-hidden rounded-lg bg-(--ui-bg-base)">
            <table class="w-full table-fixed text-sm tabular-nums">
              <thead>
                <tr>
                  <th scope="col" :class="th" class="!text-left">Feature</th>
                  <th scope="col" :class="th" class="w-12 sm:w-16">7d</th>
                  <th scope="col" :class="th" class="w-12 sm:w-16">30d</th>
                  <th scope="col" :class="th" class="w-14 sm:w-16">All</th>
                  <th scope="col" :class="th" class="hidden w-28 sm:table-cell">Last used</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in byUse(g.rows)" :key="r.id" :class="r.never && 'text-muted'">
                  <th scope="row" class="px-3 py-2 text-left font-normal align-top">
                    <span class="block truncate">{{ r.label }}</span>
                    <span v-if="!r.never" class="mt-0.5 block text-xs text-muted sm:hidden">{{ last(r) }}</span>
                  </th>
                  <template v-if="!r.never">
                    <td class="px-3 py-2 text-right align-top">{{ r.d7 }}</td>
                    <td class="px-3 py-2 text-right align-top">{{ r.d30 }}</td>
                    <td class="px-3 py-2 text-right align-top">{{ r.all }}</td>
                    <td class="hidden px-3 py-2 text-right align-top text-muted sm:table-cell">{{ last(r) }}</td>
                  </template>
                  <td v-else colspan="4" class="px-3 py-2 text-right align-top">
                    <UBadge label="never" color="neutral" variant="soft" size="sm" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
