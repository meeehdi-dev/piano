<script setup lang="ts">
definePageMeta({ layout: 'auth' })
const error = ref('')
const busy = ref(false)

async function signIn(autoFill = false) {
  busy.value = !autoFill
  error.value = ''
  const { error: e } = await authClient.signIn.passkey({ autoFill })
  busy.value = false
  if (!e) return navigateTo('/', { external: true })
  // A dismissed autofill prompt is not an error worth showing.
  if (!autoFill) error.value = 'No matching passkey was found or the request was cancelled. Try again.'
}

onMounted(async () => {
  if (await PublicKeyCredential?.isConditionalMediationAvailable?.()) signIn(true)
})
</script>

<template>
  <UCard class="w-full max-w-sm">
    <template #header>
      <h1 class="text-xl font-semibold">piano</h1>
      <p class="text-sm text-muted">Sign in to continue</p>
    </template>
    <div class="space-y-4">
      <UAlert v-if="error" color="error" variant="soft" title="Passkey sign-in failed" :description="error" />
      <input class="sr-only" autocomplete="username webauthn" tabindex="-1" aria-hidden="true">
      <UButton block size="lg" icon="i-lucide-key-round" label="Sign in with passkey" :loading="busy" @click="signIn()" />
    </div>
  </UCard>
  <UCollapsible class="w-full max-w-sm">
    <UButton color="neutral" variant="link" label="Lost your passkeys? Recovery" class="mx-auto" />
    <template #content>
      <UAlert color="info" variant="soft" title="Recover access" class="mt-2">
        <template #description>
          In Coolify → piano → Environment, set <code>SETUP_TOKEN</code> and restart. Then open
          <NuxtLink to="/setup" class="underline">/setup</NuxtLink> and enter it as your setup code. Remove it afterwards.
        </template>
      </UAlert>
    </template>
  </UCollapsible>
</template>
