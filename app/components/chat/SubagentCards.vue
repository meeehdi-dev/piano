<script setup lang="ts">
import type { SubagentView } from '#shared/types/chat'

defineProps<{ agents: SubagentView[] }>()

const active = (s: SubagentView['status']) => s === 'pending' || s === 'running'
const bad = (s: SubagentView['status']) => s === 'failed' || s === 'aborted'
const usageLine = (a: SubagentView) => {
  const u = a.usage
  if (!u) return ''
  const p: string[] = []
  if (u.turns) p.push(`${u.turns} turn${u.turns > 1 ? 's' : ''}`)
  if (u.input) p.push(`↑${formatTokens(u.input)}`)
  if (u.output) p.push(`↓${formatTokens(u.output)}`)
  if (u.cost) p.push(`$${u.cost.toFixed(4)}`)
  if (u.contextTokens > 0) p.push(`ctx:${formatTokens(u.contextTokens)}`)
  if (a.model) p.push(a.model)
  return p.join(' ')
}
</script>

<template>
  <div class="space-y-2">
    <div v-for="(a, i) in agents" :key="i" class="space-y-1 rounded-md bg-(--ui-bg-base) p-2 text-xs">
      <div class="flex items-center gap-1.5">
        <UIcon v-if="active(a.status)" name="i-lucide-loader-circle" class="size-3.5 shrink-0 animate-spin text-warning motion-reduce:animate-none" aria-hidden="true" />
        <UIcon v-else-if="bad(a.status)" name="i-lucide-x" class="size-3.5 shrink-0 text-error" aria-hidden="true" />
        <UIcon v-else name="i-lucide-check" class="size-3.5 shrink-0 text-success" aria-hidden="true" />
        <span class="font-semibold text-highlighted">{{ a.agent }}</span>
        <span class="text-muted">({{ a.source }})</span>
        <span v-if="a.step" class="text-muted">step {{ a.step }}</span>
        <span v-if="active(a.status)" class="text-warning">[{{ a.status }}]</span>
        <span v-else-if="bad(a.status)" class="text-error">[{{ a.status }}]</span>
      </div>
      <p v-if="a.error" class="whitespace-pre-wrap break-words text-error">Error: {{ a.error }}</p>
      <template v-else>
        <p v-if="a.skipped > 0" class="text-muted">… {{ a.skipped }} earlier items</p>
        <template v-for="(it, j) in a.items" :key="j">
          <p v-if="it.type === 'text'" class="whitespace-pre-wrap break-words text-toned">{{ it.text }}</p>
          <p v-else class="break-words font-mono text-muted">→ {{ it.name }} {{ it.arg }}</p>
        </template>
        <p v-if="!a.items.length && !a.skipped" class="text-muted">(no output)</p>
      </template>
      <p v-if="usageLine(a)" class="text-dimmed">{{ usageLine(a) }}</p>
    </div>
  </div>
</template>
