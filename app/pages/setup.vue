<script setup lang="ts">
definePageMeta({ layout: 'auth' })
const route = useRoute()
const { data: state, refresh } = await useAsyncData('setup-state', fetchSetupState)

const STEPS = { unlock: 0, passkey: 1, model: 2, default: 3 } as const
const items = [
  { title: 'Unlock', icon: 'i-lucide-lock-open' },
  { title: 'Passkey', icon: 'i-lucide-key-round' },
  { title: 'Connect', icon: 'i-lucide-plug' },
  { title: 'Model', icon: 'i-lucide-sparkles' },
]
const needsUnlock = computed(() => !state.value?.signedIn && !state.value?.unlocked)
// Signed in = step 1 already satisfied; deep links (?step=…) jump straight in.
const deep = STEPS[route.query.step as keyof typeof STEPS]
// Only same-origin paths: `from` feeds navigateTo.
const rawFrom = route.query.from
const from = typeof rawFrom === 'string' && /^\/(?!\/)/.test(rawFrom) ? rawFrom : rawFrom === 'settings' ? '/settings' : undefined
const step = ref(needsUnlock.value ? 0 : (deep ?? 1))

async function unlocked() { await refresh(); step.value = 1 }
</script>

<template>
  <UCard v-if="state" class="w-full max-w-lg">
    <template #header><h1 class="text-xl font-semibold">Set up piano</h1></template>
    <div class="space-y-6">
      <UStepper v-model="step" :items="items" :linear="false" disabled size="xs" />
      <SetupStepUnlock v-if="step === 0" @unlocked="unlocked" />
      <SetupStepPasskey v-else-if="step === 1" :state="state" @refresh="refresh" @next="step = 2" />
      <SetupStepConnect v-else-if="step === 2" :state="state" @refresh="refresh" @next="step = 3" />
      <SetupStepModel v-else :state="state" :from="from" @refresh="refresh" />
    </div>
  </UCard>
</template>
