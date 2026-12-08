export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui', '@nuxtjs/mdc'],
  // No /api/_mdc/highlight route and no shiki bundle: highlighting is out of scope.
  mdc: { highlight: false },
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  // SPA: SSR's internal fetches have no socket, so the loopback check in access.ts would 403 direct page loads.
  ssr: false,
  // Serve lucide from the bundled server collection; no runtime fetch to api.iconify.design.
  icon: { provider: 'server', serverBundle: { collections: ['lucide'] }, fallbackToApi: false },
  typescript: { strict: true },
  // Bind to loopback only; `tailscale serve` is the single way in (see README).
  devServer: { host: '127.0.0.1' },
  app: { head: { title: 'piano', link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }], viewport: 'width=device-width, initial-scale=1, viewport-fit=cover' } },
})
