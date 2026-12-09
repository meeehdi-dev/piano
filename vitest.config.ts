import { createRequire } from 'node:module'
import { defineConfig } from 'vitest/config'

// vue isn't hoisted by pnpm; resolve it through nuxt (no new dep) so app/utils files that import it load in node tests
const vue = createRequire(createRequire(`${process.cwd()}/package.json`).resolve('nuxt/package.json')).resolve('vue')

export default defineConfig({
  resolve: { alias: { vue } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], passWithNoTests: true, setupFiles: ['tests/setup.ts'] },
})
