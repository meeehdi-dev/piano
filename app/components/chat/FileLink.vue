<script setup lang="ts">
const props = defineProps<{ path: string; line?: number; lineEnd?: number }>()
const cwd = inject<Ref<string | undefined>>('fileCwd', ref(undefined))
const exists = useFileExists(() => props.path, cwd)
</script>

<template>
  <button
    v-if="exists"
    type="button"
    class="cursor-pointer text-primary underline underline-offset-2"
    @click="openFile(path, line, cwd, lineEnd)"
  >
    <slot />
  </button>
  <slot v-else />
</template>
