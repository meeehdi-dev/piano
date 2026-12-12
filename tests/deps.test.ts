import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// TipTap's packages must resolve to one version, or two copies of core/pm break the editor (schema mismatches).
it('all @tiptap packages share one version, with a single core and pm', () => {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8').split('\n\nsnapshots:')[0]!
  const versions = (name: string) => [...lock.matchAll(new RegExp(`^  '${name}@([^']+)':`, 'gm'))].map((m) => m[1]!)
  expect(versions('@tiptap/core')).toHaveLength(1)
  expect(versions('@tiptap/pm')).toHaveLength(1)
  const all = new Set([...lock.matchAll(/^  '@tiptap\/(?!y-tiptap)[^@']+@([^']+)':/gm)].map((m) => m[1]))
  expect([...all]).toEqual(versions('@tiptap/core'))
})
