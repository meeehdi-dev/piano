<script setup lang="ts">
// One-line value (frontmatter description) shown wrapped and grown to fit; Enter and pasted newlines become spaces.
const text = defineModel<string>({ required: true })
</script>

<template>
  <UTextarea
    :model-value="text"
    :rows="1"
    autoresize
    :maxrows="0"
    class="w-full"
    @update:model-value="text = String($event).replace(/\s*\n\s*/g, ' ')"
    @keydown.enter.prevent
  />
</template>
