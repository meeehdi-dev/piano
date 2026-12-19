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
  <UModal
    v-model:open="isOpen"
    title="Trust this project?"
    :description="open?.cwd"
    :ui="{ overlay: 'z-60', content: 'z-60' }"
  >
    <template #body>
      <p class="whitespace-pre-wrap break-words text-sm text-toned">{{ open?.prompt }}</p>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton
          v-for="(o, i) in open?.options ?? []"
          :key="o.choice"
          :label="o.label"
          :color="i === 0 ? 'primary' : 'neutral'"
          :variant="i === 0 ? 'solid' : 'soft'"
          :type="i === 0 ? 'submit' : 'button'"
          @click="answer(o.choice)"
        />
      </div>
    </template>
  </UModal>
</template>
