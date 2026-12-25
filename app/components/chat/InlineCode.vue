<script setup lang="ts">
const toast = useToast()
const title = ref<string>()
const isLinked = (e: Event) => !!(e.currentTarget as HTMLElement).closest('a, button')

async function onClick(e: MouseEvent) {
  const action = chipAction({
    linked: isLinked(e),
    modifier: e.metaKey || e.ctrlKey,
    selected: getSelection()?.isCollapsed === false,
  })
  if (action === 'open') return // the link or file button around the chip handles it
  e.preventDefault()
  e.stopPropagation()
  if (action === 'none') return
  try {
    await navigator.clipboard.writeText((e.currentTarget as HTMLElement).textContent)
    toast.add({ id: 'copied', title: 'Copied' })
  } catch {
    toast.add({ title: 'Could not copy the code', color: 'error' })
  }
}
</script>

<template>
  <ProseCode
    class="cursor-pointer transition-colors hover:bg-accented"
    :title="title"
    @pointerenter="title = isLinked($event) ? 'Cmd/Ctrl+click to open' : undefined"
    @click="onClick"
  >
    <slot />
  </ProseCode>
</template>
