<script setup lang="ts">
const props = defineProps<{ state: SetupState }>()
const emit = defineEmits<{ next: []; refresh: [] }>()

const passkeys = ref<Array<{ id: string; name?: string | null; createdAt: string | Date }>>([])
const refresh = async () => { passkeys.value = (await authClient.passkey.listUserPasskeys()).data ?? [] }
onMounted(() => { if (props.state.signedIn) refresh() })
const name = ref('My passkey')
const error = ref('')
const busy = ref(false)
const renaming = ref<string>()
const renameTo = ref('')
const deleting = ref<{ id: string; name?: string | null }>()
const open = computed({ get: () => !!deleting.value, set: (v) => { if (!v) deleting.value = undefined } })

// First setup: signed out, unlocked by the setup code. Otherwise a fresh session is needed.
const first = computed(() => !props.state.signedIn)
const needsConfirm = computed(() => props.state.signedIn && !props.state.freshSession)

async function guard(fn: () => Promise<{ error?: { message?: string } | null } | void>) {
  busy.value = true
  error.value = ''
  const r = await fn()
  busy.value = false
  if (r?.error) error.value = r.error.message || 'That did not work. Try again.'
  else emit('refresh')
  return r
}

const create = () => guard(() => authClient.passkey.addPasskey({ name: name.value.trim() || 'My passkey', createSession: first.value }))
// Signing in again makes the session fresh.
const confirm = () => guard(() => authClient.signIn.passkey())
const rename = async (id: string) => { await guard(() => authClient.passkey.updatePasskey({ id, name: renameTo.value.trim() })); renaming.value = undefined; refresh() }
const remove = async () => { await guard(() => authClient.passkey.deletePasskey({ id: deleting.value!.id })); deleting.value = undefined; refresh() }
</script>

<template>
  <div class="space-y-4">
    <div>
      <h2 class="text-lg font-semibold">{{ first ? 'Create your passkey' : 'Passkeys' }}</h2>
      <p class="text-sm text-muted">{{ first ? 'This is how you sign in from now on.' : 'Replace one by adding the new one first, then deleting the old.' }}</p>
    </div>
    <SetupHowTo title="What is a passkey?">
      <p>Saved by your device (Face ID, Touch ID, Windows Hello, or a password manager). Add one per device, e.g. phone + laptop.</p>
    </SetupHowTo>
    <UAlert v-if="error" color="error" variant="soft" :description="error" />

    <form v-if="first" class="space-y-4" @submit.prevent="create">
      <UFormField label="Passkey name"><UInput v-model="name" class="w-full" autocomplete="off" /></UFormField>
      <UButton type="submit" block size="lg" icon="i-lucide-key-round" label="Create passkey" :loading="busy" />
    </form>

    <template v-else-if="needsConfirm">
      <UAlert color="info" variant="soft" title="Confirm it’s you" description="Your session is a few days old. Confirm with your passkey to manage passkeys." />
      <UButton block size="lg" icon="i-lucide-key-round" label="Confirm with your passkey" :loading="busy" @click="confirm" />
    </template>

    <template v-else>
      <ul class="space-y-2">
        <li v-for="p in passkeys" :key="p.id" class="flex items-center gap-2 rounded-lg bg-(--ui-bg-panel) p-3">
          <UIcon name="i-lucide-key-round" class="size-4" />
          <form v-if="renaming === p.id" class="flex grow gap-2" @submit.prevent="rename(p.id)">
            <UInput v-model="renameTo" class="grow" autofocus aria-label="Passkey name" />
            <UButton type="submit" label="Save" /><UButton color="neutral" variant="ghost" label="Cancel" @click="renaming = undefined" />
          </form>
          <template v-else>
            <div class="min-w-0 grow"><b class="truncate">{{ p.name || 'Passkey' }}</b><p class="text-xs text-muted">Added {{ new Date(p.createdAt).toLocaleDateString() }}</p></div>
            <UButton color="neutral" variant="ghost" icon="i-lucide-pencil" aria-label="Rename" @click="renaming = p.id; renameTo = p.name || ''" />
            <UButton color="neutral" variant="ghost" icon="i-lucide-trash-2" :disabled="passkeys.length < 2" :aria-label="passkeys.length < 2 ? 'Cannot delete the last passkey' : 'Delete'" @click="deleting = p" />
          </template>
        </li>
      </ul>
      <form class="flex gap-2" @submit.prevent="create">
        <UInput v-model="name" class="grow" aria-label="New passkey name" /><UButton type="submit" icon="i-lucide-plus" label="Add another" :loading="busy" />
      </form>
    </template>

    <UButton v-if="!first && !needsConfirm" block color="neutral" variant="soft" label="Continue" @click="emit('next')" />

    <UModal v-model:open="open" title="Delete passkey?" :description="`“${deleting?.name || 'Passkey'}” will no longer be able to sign in. This cannot be undone.`">
      <template #footer>
        <UButton color="neutral" variant="ghost" label="Cancel" @click="deleting = undefined" /><UButton color="error" label="Delete" @click="remove" />
      </template>
    </UModal>
  </div>
</template>
