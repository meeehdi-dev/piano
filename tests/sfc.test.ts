import { createRequire } from 'node:module'
import { globSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
// vue isn't hoisted by pnpm; resolve it through nuxt (no new dep)
const req = createRequire(createRequire(`${process.cwd()}/package.json`).resolve('nuxt/package.json'))
const { parse } = req('vue/compiler-sfc') as typeof import('vue/compiler-sfc')
it.each(globSync('app/**/*.vue'))('%s parses', (f) => {
  expect(parse(readFileSync(f, 'utf8'), { filename: f }).errors.map((e) => String((e as Error).message ?? e))).toEqual(
    [],
  )
})
