<script setup lang="ts">
const { open, answer } = useTrust()
const isOpen = computed({
  get: () => !!open.value,
  set: (v) => {
    if (!v) answer(null)
  },
})
</script>

<template>
  <!-- z-60: it opens on top of other dialogs (e.g. Move to worktree), which sit at the default z-index. -->
  <UModal v-model:open="isOpen" title="Trust this project?" :ui="{ overlay: 'z-60', content: 'z-60' }">
    <template #body>
      <p class="font-mono text-sm break-all rounded-md bg-(--ui-bg-field) px-3 py-2">{{ open?.cwd }}</p>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton
          v-for="o in open?.options ?? []"
          :key="o.choice"
          :label="o.label"
          :color="o.choice === 'trust' ? 'primary' : 'neutral'"
          :variant="o.choice === 'trust' ? 'solid' : 'soft'"
          :type="o.choice === 'trust' ? 'submit' : 'button'"
          @click="answer(o.choice)"
        />
      </div>
    </template>
  </UModal>
</template>
