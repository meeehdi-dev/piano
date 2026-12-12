<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'
import type { SettingsSection } from '~/composables/useSettingsModal'

const { state } = useSettingsModal()
const { load } = useSettings()
const loadError = ref('')
const ready = ref(false)
watch(
  () => state.value.open,
  async (o) => {
    if (!o) {
      ready.value = false
      return
    }
    loadError.value = ''
    try {
      await load()
      ready.value = true
    } catch (e) {
      loadError.value = apiError(e, 'Could not load settings.').message
    }
  },
  { immediate: true },
)

const sections: { label: string; value: SettingsSection; icon: string }[] = [
  { label: 'General', value: 'general', icon: 'i-lucide-sliders-horizontal' },
  { label: 'Queue', value: 'queue', icon: 'i-lucide-list-ordered' },
  { label: 'Retry', value: 'retry', icon: 'i-lucide-rotate-cw' },
  { label: 'Compaction', value: 'compaction', icon: 'i-lucide-shrink' },
  { label: 'Instructions', value: 'instructions', icon: 'i-lucide-file-text' },
  { label: 'Agents', value: 'agents', icon: 'i-lucide-bot' },
  { label: 'Skills', value: 'skills', icon: 'i-lucide-wrench' },
  { label: 'Prompts', value: 'prompts', icon: 'i-lucide-message-square-text' },
]
const items = computed<NavigationMenuItem[]>(() =>
  sections.map((s) => ({
    label: s.label,
    icon: s.icon,
    active: state.value.section === s.value,
    onSelect: () => {
      state.value.section = s.value
      state.value.agent = undefined
    },
  })),
)
const title = computed(() => sections.find((s) => s.value === state.value.section)?.label)
</script>

<template>
  <UModal
    v-model:open="state.open"
    title="Settings"
    description="Edits pi's own config files."
    :ui="{ content: 'sm:max-w-4xl', body: 'p-0 sm:p-0' }"
  >
    <template #body>
      <div class="flex min-h-96 flex-col sm:h-[70vh] sm:flex-row">
        <!-- Mobile: a scrollable horizontal strip; desktop: a vertical sidebar. -->
        <nav
          aria-label="Settings sections"
          class="shrink-0 overflow-x-auto bg-(--ui-bg-panel) p-2 sm:w-48 sm:overflow-y-auto"
        >
          <UNavigationMenu :items="items" orientation="vertical" color="neutral" class="hidden sm:block" />
          <UNavigationMenu
            :items="items"
            orientation="horizontal"
            color="neutral"
            class="sm:hidden"
            :ui="{ link: 'whitespace-nowrap' }"
          />
        </nav>
        <div class="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <h2 class="mb-4 text-lg font-semibold">{{ title }}</h2>
          <p v-if="loadError" role="alert" class="text-sm text-error">{{ loadError }}</p>
          <p v-else-if="!ready" class="text-sm text-muted">Loading…</p>
          <template v-else>
            <SettingsForm
              v-if="['general', 'queue', 'retry', 'compaction'].includes(state.section)"
              :key="state.section"
              :section="state.section as 'general'"
            />
            <SettingsInstructions v-else-if="state.section === 'instructions'" />
            <SettingsAgents v-else-if="state.section === 'agents'" />
            <SettingsLibrary v-else :key="state.section" :kind="state.section as 'skills'" />
          </template>
        </div>
      </div>
    </template>
  </UModal>
</template>
