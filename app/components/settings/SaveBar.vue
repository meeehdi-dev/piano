<script setup lang="ts">
defineProps<{ dirty: boolean; saving: boolean; error?: string }>()
defineEmits<{ save: []; reset: [] }>()
</script>

<template>
  <!-- Rendered in the settings modal's bottom bar (sidebar color, below the scroll area). -->
  <Teleport defer to="#settings-save">
    <div class="flex flex-wrap items-center justify-end gap-2">
      <p v-if="error" role="alert" class="me-auto text-sm text-error">{{ error }}</p>
      <span v-else-if="dirty" class="me-auto text-sm text-muted">Unsaved changes</span>
      <UButton
        v-if="dirty"
        label="Discard"
        icon="i-lucide-undo-2"
        color="neutral"
        variant="soft"
        :disabled="saving"
        @click="$emit('reset')"
      />
      <UButton label="Save" icon="i-lucide-save" :loading="saving" :disabled="!dirty" @click="$emit('save')" />
    </div>
  </Teleport>
</template>
