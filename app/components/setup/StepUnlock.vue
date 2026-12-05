<script setup lang="ts">
const emit = defineEmits<{ unlocked: [] }>()
const code = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  busy.value = true
  error.value = ''
  try {
    await $fetch('/api/setup/grant', { method: 'POST', body: { code: code.value } })
    emit('unlocked')
  } catch (e: any) {
    error.value = e?.data?.message || 'That code didn’t work'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="submit">
    <div>
      <h2 class="text-lg font-semibold">Unlock setup</h2>
      <p class="text-sm text-muted">Prove you control this server.</p>
    </div>
    <SetupHowTo title="Where to find the setup code">
      <p>Open <b>Coolify → piano → Logs</b> and copy the <code>piano setup code:</code> line.</p>
      <p>Recovering? Use the <code>SETUP_TOKEN</code> you set in Coolify → Environment.</p>
    </SetupHowTo>
    <UFormField label="Setup code" :error="error || undefined">
      <UInput v-model="code" class="w-full font-mono" placeholder="XXXX-XXXX-XXXX-…" autocomplete="off" autocapitalize="characters" spellcheck="false" />
    </UFormField>
    <UButton type="submit" block size="lg" label="Unlock" :loading="busy" :disabled="!code.trim()" />
  </form>
</template>
