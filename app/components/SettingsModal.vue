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
  { label: 'Piano', value: 'piano', icon: 'i-lucide-piano' },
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
const current = computed(() => sections.find((s) => s.value === state.value.section))
</script>

<template>
  <UModal
    v-model:open="state.open"
    title="Settings"
    description="Edits pi's config files and piano's own settings."
    :content="{}"
    :ui="{
      content:
        'sm:h-[85dvh] sm:max-w-6xl max-sm:inset-0 max-sm:size-full max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none',
      body: 'flex min-h-0 flex-col p-0 sm:p-0 md:flex-row',
    }"
  >
    <template #body>
      <!-- Sidebar on desktop; on mobile the same menu is a compact grid above the content. -->
      <nav aria-label="Settings sections" class="shrink-0 overflow-y-auto p-2 md:w-52">
        <UNavigationMenu
          :items="items"
          orientation="vertical"
          highlight
          :ui="{ list: 'max-md:flex max-md:overflow-x-auto', link: 'shrink-0 whitespace-nowrap' }"
        />
      </nav>
      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <div class="min-h-0 flex-1 overflow-y-auto p-2">
          <UCard
            variant="soft"
            :ui="{
              header: 'title-divider p-2 sm:p-2 [--divider-inset:--spacing(2)]',
              body: 'p-2 sm:p-2',
            }"
          >
            <template #header>
              <div class="relative flex min-h-8 items-center justify-center">
                <!-- Sub-pages (Agents, Skills, Prompts) teleport their back and delete buttons here. -->
                <div id="settings-back" class="absolute inset-y-0 left-0 flex items-center" />
                <h2 class="flex items-center gap-2 font-bold">
                  <UIcon v-if="current" :name="current.icon" class="size-4 text-primary" />{{ current?.label }}
                </h2>
                <div id="settings-actions" class="absolute inset-y-0 right-0 flex items-center" />
              </div>
            </template>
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
              <SettingsPiano v-else-if="state.section === 'piano'" />
              <SettingsLibrary v-else :key="state.section" :kind="state.section as 'skills'" />
            </template>
          </UCard>
        </div>
        <!-- Save bar slot: outside the scroll area, so it is always visible and never covers content. -->
        <div id="settings-save" class="shrink-0 p-2 pb-[max(--spacing(2),env(safe-area-inset-bottom))] empty:hidden" />
      </div>
    </template>
  </UModal>
</template>
