<script setup lang="ts">
// One sidebar subtree: the list plus a hit strip over its vertical line that collapses it (the parent shows a badge instead).
defineProps<{ domId: string; what: string; name: string; level: 1 | 2; collapsible: boolean }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <div class="relative ml-7">
    <button
      v-if="collapsible"
      :id="`${domId}-strip`"
      type="button"
      class="peer absolute inset-y-0 -left-4 z-10 w-4 cursor-pointer"
      aria-expanded="true"
      :aria-controls="`${domId}-list`"
      :aria-label="`Collapse ${what} of ${name}`"
      @click="$emit('toggle')"
    />
    <ul
      :id="`${domId}-list`"
      :class="[
        level === 1 ? '[--tree:var(--ui-border-accented)]' : '[--tree:var(--ui-border)]',
        'peer-hover:[--tree:var(--ui-text-dimmed)] peer-focus-visible:[--tree:var(--ui-text-dimmed)]',
      ]"
    >
      <slot />
    </ul>
  </div>
</template>
