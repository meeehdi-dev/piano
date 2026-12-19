<script setup lang="ts">
import type { Block } from '~/utils/toolView'

defineProps<{ blocks: Block[] }>()
const tone = { '+': 'bg-success/10 text-success', '-': 'bg-error/10 text-error', ' ': 'text-muted' }
const mark = { '+': 'bg-success/25', '-': 'bg-error/25', ' ': '' }
</script>

<template>
  <template v-for="(b, i) in blocks" :key="i">
    <div v-if="b.kind === 'qa'" class="space-y-2">
      <div v-for="(it, j) in b.items" :key="j" class="space-y-1 rounded-md bg-(--ui-bg-panel) p-2">
        <div class="whitespace-pre-wrap wrap-anywhere font-semibold text-highlighted">{{ it.q }}</div>
        <div v-if="it.options?.length" class="flex flex-wrap gap-1">
          <UBadge
            v-for="o in it.options"
            :key="o"
            :color="o === it.a ? 'primary' : 'neutral'"
            :variant="o === it.a ? 'solid' : 'soft'"
            class="max-w-full whitespace-normal wrap-anywhere"
            :aria-label="o === it.a ? `${o} (chosen)` : undefined"
          >
            {{ o }}<span v-if="o === it.recommended" class="opacity-75">· Recommended</span>
          </UBadge>
        </div>
        <div
          v-if="it.a !== undefined && !it.options?.includes(it.a)"
          class="whitespace-pre-wrap wrap-anywhere text-highlighted"
        >
          <span class="text-dimmed" aria-hidden="true">→ </span>{{ it.a }}
        </div>
      </div>
    </div>
    <div v-else class="space-y-1">
      <div v-if="'label' in b && (b.label || ('meta' in b && b.meta))" class="flex flex-wrap items-baseline gap-x-2">
        <span v-if="b.label" class="font-semibold text-highlighted">{{ b.label }}</span>
        <span v-if="'meta' in b && b.meta" class="text-muted">{{ b.meta }}</span>
      </div>
      <ChatText v-if="b.kind === 'md'" :text="b.text" :streaming="false" class="rounded-md bg-(--ui-bg-panel) p-2" />
      <div
        v-else-if="b.kind === 'text'"
        class="whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-toned"
      >
        {{ b.text }}
      </div>
      <ul
        v-else-if="b.kind === 'list'"
        class="list-inside list-disc space-y-0.5 rounded-md bg-(--ui-bg-panel) p-2 text-toned"
      >
        <li v-for="it in b.items" :key="it" class="break-words">{{ it }}</li>
      </ul>
      <div v-else-if="b.kind === 'diff'" class="overflow-x-auto rounded-md bg-(--ui-bg-panel) p-2 font-mono">
        <div class="w-max min-w-full">
          <div v-for="(r, j) in b.rows" :key="j" class="flex gap-2 whitespace-pre" :class="tone[r.sign]">
            <span class="w-8 shrink-0 select-none text-end text-muted">{{ r.num }}</span>
            <span class="w-2 shrink-0 select-none">{{ r.sign === ' ' ? '' : r.sign }}</span>
            <span
              ><span v-for="(p, k) in r.parts" :key="k" :class="p.changed ? mark[r.sign] : ''">{{ p.text }}</span></span
            >
          </div>
        </div>
      </div>
    </div>
  </template>
</template>
