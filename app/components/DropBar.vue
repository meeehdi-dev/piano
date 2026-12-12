<script setup lang="ts">
defineProps<{ at?: 'before' | 'after' }>()
</script>

<template>
  <span
    v-if="at"
    aria-hidden="true"
    class="pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-primary"
    :class="at === 'after' ? 'bottom-0' : 'top-0'"
  />
</template>
