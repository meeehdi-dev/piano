export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui', '@nuxtjs/mdc'],
  // No /api/_mdc/highlight route and no shiki bundle: highlighting is out of scope.
  mdc: { highlight: false },
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  typescript: { strict: true },
  // Bind to loopback only; `tailscale serve` is the single way in (see README).
  devServer: { host: '127.0.0.1' },
  app: { head: { title: 'piano', viewport: 'width=device-width, initial-scale=1, viewport-fit=cover' } },
})
