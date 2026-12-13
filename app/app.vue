<template>
  <UApp :toaster="toaster">
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>

<script setup lang="ts">
// Phones (< sm): toasts at the top, clear of the composer and the notch. SPA, so matchMedia is always there.
const phone = matchMedia('(width < 40rem)')
const isPhone = ref(phone.matches)
phone.addEventListener('change', (e) => (isPhone.value = e.matches))
const toaster = computed(() =>
  isPhone.value
    ? { position: 'top-center' as const, ui: { viewport: 'top-[max(--spacing(4),env(safe-area-inset-top))]' } }
    : {},
)
</script>
