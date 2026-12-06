export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui', '@nuxtjs/mdc'],
  // No /api/_mdc/highlight route (unauthenticated) and no shiki bundle: highlighting is out of scope.
  mdc: { highlight: false },
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  typescript: { strict: true },
  // Keep external (S8 image must ship packages/pi-claude-code/dist + link it into node_modules) so claude-cli.js's `new URL('./inert-mcp.mjs', import.meta.url)` resolves next to the file.
  nitro: { externals: { external: ['@piano/pi-claude-code'] }, rollupConfig: { external: [/^@piano\/pi-claude-code/] } },
  app: { head: { title: 'piano', viewport: 'width=device-width, initial-scale=1, viewport-fit=cover' } },
})
