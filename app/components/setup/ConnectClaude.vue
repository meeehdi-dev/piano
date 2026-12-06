<script setup lang="ts">
const emit = defineEmits<{ connected: [] }>()

type Phase = 'idle' | 'starting' | 'awaiting_code' | 'verifying' | 'connected' | 'error'
const phase = ref<Phase>('idle')
const url = ref('')
const code = ref('')
const token = ref('')
const error = ref('')
const errorCode = ref('')
const tokenBusy = ref(false)
const plan = ref('')

function fail(e: unknown) {
  const r = apiError(e)
  error.value = r.message
  errorCode.value = r.code ?? ''
  phase.value = 'error'
}

async function start() {
  phase.value = 'starting'
  error.value = ''
  try {
    url.value = (await $fetch<{ url: string }>('/api/model-access/claude/start', { method: 'POST' })).url
    code.value = ''
    phase.value = 'awaiting_code'
  } catch (e) { fail(e) }
}

async function finish() {
  if (!code.value.trim()) return
  phase.value = 'verifying'
  try {
    const r = await $fetch<{ plan?: string }>('/api/model-access/claude/finish', { method: 'POST', body: { code: code.value.trim() } })
    plan.value = r.plan ? r.plan.charAt(0).toUpperCase() + r.plan.slice(1) : ''
    phase.value = 'connected'
    emit('connected')
  } catch (e) { fail(e) }
}

async function cancel() {
  await $fetch('/api/model-access/claude/cancel', { method: 'POST' }).catch(() => {})
  phase.value = 'idle'
}

async function saveToken() {
  if (!token.value.trim()) return
  tokenBusy.value = true
  error.value = ''
  try {
    await $fetch('/api/model-access', { method: 'PUT', body: { kind: 'claude_code', token: token.value.trim() } })
    phase.value = 'connected'
    emit('connected')
  } catch (e) { fail(e) }
  tokenBusy.value = false
}

onBeforeUnmount(() => { if (phase.value === 'awaiting_code') $fetch('/api/model-access/claude/cancel', { method: 'POST' }).catch(() => {}) })
</script>

<template>
  <div class="space-y-4">
    <SetupHowTo title="Before you start">
      <p>Needs a Claude <b>Pro or Max</b> plan. Sign in on claude.ai and paste the code back here. Works from your phone, no terminal needed.</p>
    </SetupHowTo>

    <UAlert v-if="phase === 'error'" color="error" variant="soft" title="Could not connect" :description="error" :data-code="errorCode" />

    <UButton v-if="phase === 'idle' || phase === 'error'" block size="lg" :label="phase === 'error' ? 'Try again' : 'Connect Claude'" icon="i-lucide-plug" @click="start" />
    <UButton v-else-if="phase === 'starting'" block size="lg" loading label="Starting…" disabled />

    <form v-else-if="phase === 'awaiting_code' || phase === 'verifying'" class="space-y-4" @submit.prevent="finish">
      <UButton :to="url" target="_blank" rel="noopener" block size="lg" color="neutral" variant="soft" trailing-icon="i-lucide-external-link" label="Open claude.ai" />
      <UFormField label="Paste the code claude.ai shows you">
        <UInput v-model="code" class="w-full" autocomplete="off" spellcheck="false" placeholder="Paste code…" :disabled="phase === 'verifying'" autofocus />
      </UFormField>
      <div class="flex gap-2">
        <UButton type="submit" class="grow justify-center" label="Connect" :loading="phase === 'verifying'" :disabled="!code.trim()" />
        <UButton color="neutral" variant="ghost" label="Cancel" :disabled="phase === 'verifying'" @click="cancel" />
      </div>
    </form>

    <UAlert v-else-if="phase === 'connected'" color="success" variant="soft" icon="i-lucide-circle-check" :title="plan ? `Claude ${plan} connected` : 'Claude subscription connected'" description="Usage is billed to your Pro or Max plan, not API credits." />

    <UCollapsible v-if="phase !== 'connected'">
      <UButton color="neutral" variant="link" class="p-0" trailing-icon="i-lucide-chevron-down" label="Already have a token?" />
      <template #content>
        <form class="space-y-3 pt-3" @submit.prevent="saveToken">
          <p class="text-sm text-muted">
            <ULink to="https://code.claude.com/docs/en/setup" target="_blank" rel="noopener">Install Claude Code</ULink>, run <code>claude setup-token</code> (the token is long: copy all of it), and paste the token.
            <ULink to="https://code.claude.com/docs/en/authentication#generate-a-long-lived-token" target="_blank" rel="noopener">Docs</ULink>
          </p>
          <UInput v-model="token" class="w-full" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-oat01-…" aria-label="Claude token" />
          <UButton type="submit" color="neutral" variant="soft" label="Verify token" :loading="tokenBusy" :disabled="!token.trim()" />
        </form>
      </template>
    </UCollapsible>
  </div>
</template>
