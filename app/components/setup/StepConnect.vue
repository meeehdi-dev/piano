<script setup lang="ts">
const props = defineProps<{ state: SetupState }>()
const emit = defineEmits<{ next: []; refresh: [] }>()

const tabs = [
  { label: 'Claude subscription', value: 'claude', slot: 'claude' as const },
  { label: 'API key', value: 'api', slot: 'api' as const },
]
const tab = ref('claude')
const changing = ref(false)
const cur = computed(() => props.state.modelAccess)
const summary = computed(() => cur.value?.kind === 'claude_code' ? (cur.value.plan ? `Claude ${cur.value.plan.charAt(0).toUpperCase()}${cur.value.plan.slice(1)}` : 'Claude subscription') : `API key (${cur.value?.provider})`)

function connected() { emit('refresh'); emit('next') }
</script>

<template>
  <div class="space-y-4">
    <template v-if="cur && !changing">
      <div>
        <h2 class="text-lg font-semibold">Model access</h2>
        <p class="text-sm text-muted">How piano reaches a model.</p>
      </div>
      <div class="flex items-center gap-3 rounded-lg bg-(--ui-bg-panel) p-3">
        <UIcon name="i-lucide-circle-check" class="size-5 text-success" />
        <div class="min-w-0 grow">
          <b>{{ summary }} · connected</b>
          <p v-if="cur.tokenCreatedAt" class="text-xs text-muted">Connected {{ new Date(cur.tokenCreatedAt).toLocaleDateString() }}</p>
        </div>
      </div>
      <div class="flex gap-2">
        <UButton class="grow justify-center" label="Keep" @click="emit('next')" />
        <UButton color="neutral" variant="soft" class="grow justify-center" label="Reconnect" @click="changing = true" />
      </div>
    </template>
    <template v-else>
      <div>
        <h2 class="text-lg font-semibold">Connect a model</h2>
        <p class="text-sm text-muted">Use your Claude subscription, or an API key.</p>
      </div>
      <UTabs v-model="tab" :items="tabs" :content="true" class="w-full" :ui="{ trigger: 'grow' }">
        <template #default="{ item }">
          {{ item.label }}<UBadge v-if="item.value === 'claude'" label="Recommended" size="sm" class="ml-2" />
        </template>
        <template #claude><div class="pt-4"><SetupConnectClaude @connected="connected" /></div></template>
        <template #api><div class="pt-4"><SetupConnectApiKey @connected="connected" /></div></template>
      </UTabs>
      <UButton v-if="cur" color="neutral" variant="ghost" block label="Cancel" @click="changing = false" />
    </template>
  </div>
</template>
