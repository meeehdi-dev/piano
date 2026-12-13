export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui', '@comark/vue'],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  // SPA: SSR's internal fetches have no socket, so the loopback check in access.ts would 403 direct page loads.
  ssr: false,
  // Serve lucide from the bundled server collection; no runtime fetch to api.iconify.design.
  icon: { provider: 'server', serverBundle: { collections: ['lucide'] }, fallbackToApi: false },
  typescript: { strict: true },
  // Bind to loopback only; `tailscale serve` is the single way in (see README).
  devServer: { host: '127.0.0.1' },
  // Vite dev blocks unknown Host headers; let the tailnet name through (access.ts still enforces PIANO_HOSTS).
  vite: { server: { allowedHosts: ['.ts.net'] } },
  app: {
    head: {
      title: 'piano',
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
      viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
    },
  },
})
