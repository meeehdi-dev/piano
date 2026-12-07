import { icons } from '@iconify-json/lucide'
import { describe, expect, it } from 'vitest'
import { normIcon } from '../server/utils/icons'

const alias = Object.keys(icons.aliases ?? {})[0]!

describe('normIcon', () => {
  it('accepts valid names', () => expect(normIcon('folder')).toBe('folder'))
  it('accepts aliases', () => expect(normIcon(alias)).toBe(alias))
  it('strips prefixes', () => {
    expect(normIcon('i-lucide-folder')).toBe('folder')
    expect(normIcon('lucide:folder')).toBe('folder')
  })
  it('strips quotes, backticks, trailing dot, case', () => {
    expect(normIcon('`Folder`.')).toBe('folder')
    expect(normIcon('"folder"')).toBe('folder')
  })
  it('turns spaces/underscores into dashes', () => {
    expect(normIcon(' Git Branch ')).toBe('git-branch')
    expect(normIcon('git_branch')).toBe('git-branch')
  })
  it('rejects junk and empty', () => {
    expect(normIcon('not-an-icon-xyz')).toBeUndefined()
    expect(normIcon('')).toBeUndefined()
    expect(normIcon('   ')).toBeUndefined()
  })
})
