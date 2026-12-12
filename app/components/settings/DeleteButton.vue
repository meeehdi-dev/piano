<script setup lang="ts">
// Header delete action (teleported next to the title) with a confirm popover.
const { label, note } = defineProps<{ label: string; note?: string; busy: boolean }>()
const emit = defineEmits<{ confirm: [] }>()
const open = ref(false)
</script>

<template>
  <Teleport defer to="#settings-actions">
    <UPopover v-model:open="open" :content="{ align: 'end' }">
      <UButton icon="i-lucide-trash-2" :label="label" color="error" variant="soft" :loading="busy" />
      <template #content>
        <div class="flex max-w-xs flex-col gap-2 p-3">
          <p class="text-sm">{{ label }}?</p>
          <p v-if="note" class="text-xs text-muted">{{ note }}</p>
          <div class="flex gap-2">
            <UButton
              label="Delete"
              icon="i-lucide-trash-2"
              color="error"
              :loading="busy"
              @click="
                () => {
                  open = false
                  emit('confirm')
                }
              "
            />
            <UButton label="Keep" color="neutral" variant="soft" @click="open = false" />
          </div>
        </div>
      </template>
    </UPopover>
  </Teleport>
</template>
