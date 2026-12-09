<script setup lang="ts">
defineProps<{ collapsed: boolean; lg: boolean }>()
const open = defineModel<boolean>('open', { default: false })
</script>

<template>
  <UDashboardSidebar
    id="tools"
    side="right"
    resizable
    :min-size="240"
    :max-size="480"
    :default-size="360"
    :toggle="false"
    :auto-close="false"
    :menu="{ side: 'right' }"
    :open="open"
    class="scroll-shadow min-w-0 bg-(--ui-bg-base)"
    :class="collapsed && 'lg:w-0!'"
    :inert="lg && collapsed"
    :ui="{ content: 'bg-(--ui-bg-base)', header: 'px-2', body: 'lg:min-w-(--width) gap-2 px-2 pt-0', handle: collapsed ? 'lg:hidden' : '' }"
    @update:open="v => { if (!v) open = false }"
  >
    <template #header>
      <UIcon name="i-lucide-list-checks" class="size-4 shrink-0 text-muted" aria-hidden="true" />
      <h2 class="text-sm font-semibold text-muted">Tools</h2>
    </template>
    <slot />
  </UDashboardSidebar>
</template>
