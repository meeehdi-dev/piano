<script setup lang="ts">
const { agents, refresh } = useAgents()
const { state } = useSettingsModal()
await refresh()
// null = list, 'new' = create form, else agent id. The modal's `agent` (sidebar Edit / +) preselects it.
const sel = ref<string | null>(state.value.agent ?? null)
watch(
  () => state.value.agent,
  (v) => {
    if (v) sel.value = v
  },
)
const current = computed(() => agents.value.find((a) => a.id === sel.value))
const close = () => {
  sel.value = null
  state.value.agent = undefined
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <template v-if="sel === null">
      <ul v-if="agents.length" class="flex flex-col gap-1 rounded-lg bg-(--ui-bg-panel) p-1">
        <li v-for="a in agents" :key="a.id">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-elevated"
            @click="sel = a.id"
          >
            <UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="size-4 shrink-0" />
            <span class="truncate">{{ a.name }}</span>
            <UBadge v-if="a.mode !== 'all'" :label="a.mode" color="neutral" variant="soft" size="sm" />
            <UBadge v-if="a.error" label="Broken" color="error" variant="soft" size="sm" />
            <span class="min-w-0 truncate text-xs" :class="a.error ? 'text-error' : 'text-muted'">{{
              a.error || a.description
            }}</span>
          </button>
        </li>
      </ul>
      <UButton label="New agent" icon="i-lucide-plus" class="self-start" @click="sel = 'new'" />
    </template>
    <template v-else>
      <UButton
        label="All agents"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="self-start"
        @click="close"
      />
      <SettingsAgentEditor v-if="sel === 'new'" @saved="close" @cancel="close" />
      <SettingsAgentEditor
        v-else-if="current"
        :key="current.id + (current.error ?? '')"
        :agent="current"
        @deleted="close"
        @saved="close"
      />
      <p v-else class="text-sm text-muted">This agent no longer exists.</p>
    </template>
  </div>
</template>
