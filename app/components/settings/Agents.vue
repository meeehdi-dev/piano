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
      <ul v-if="agents.length" class="flex flex-col gap-1 rounded-lg bg-(--ui-bg-base) p-1">
        <li v-for="a in agents" :key="a.id">
          <button
            type="button"
            class="flex w-full items-start gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-elevated"
            @click="sel = a.id"
          >
            <UIcon :name="`i-lucide-${a.icon ?? 'bot'}`" class="mt-0.5 size-4 shrink-0 text-primary" />
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="flex items-center gap-2">
                <span class="truncate font-medium">{{ a.name }}</span>
                <UBadge
                  v-if="a.mode !== 'all'"
                  :label="a.mode"
                  :color="a.mode === 'primary' ? 'primary' : 'secondary'"
                  variant="soft"
                  size="sm"
                />
                <UBadge v-if="a.error" label="Broken" color="error" variant="soft" size="sm" />
              </span>
              <span class="line-clamp-2 text-xs" :class="a.error ? 'text-error' : 'text-muted'">{{
                a.error || a.description
              }}</span>
            </span>
          </button>
        </li>
      </ul>
      <UButton label="New agent" icon="i-lucide-plus" class="self-start" @click="sel = 'new'" />
    </template>
    <template v-else>
      <Teleport defer to="#settings-back">
        <UButton label="All agents" icon="i-lucide-arrow-left" color="neutral" variant="soft" @click="close" />
      </Teleport>
      <SettingsAgentEditor v-if="sel === 'new'" @saved="close" />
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
