<script setup lang="ts">
defineProps<{ dirty: boolean; saving: boolean; error?: string }>()
defineEmits<{ save: []; reset: [] }>()
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <UButton label="Save" :loading="saving" :disabled="!dirty" @click="$emit('save')" />
    <UButton v-if="dirty" label="Discard" color="neutral" variant="soft" :disabled="saving" @click="$emit('reset')" />
    <span v-if="dirty" class="text-sm text-muted">Unsaved changes</span>
    <p v-if="error" role="alert" class="w-full text-sm text-error">{{ error }}</p>
  </div>
</template>
