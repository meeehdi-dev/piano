import { describe, expect, it } from 'vitest'
import { toolLabel } from '../shared/utils/toolLabel'

describe('toolLabel', () => {
  it('string args as is', () => expect(toolLabel('ls -la')).toBe('ls -la'))
  it('first known key', () => {
    expect(toolLabel({ command: 'ls', path: '/x' })).toBe('ls')
    expect(toolLabel({ foo: 1, file_path: '/a' })).toBe('/a')
  })
  it('JSON fallback, empty for nothing', () => {
    expect(toolLabel({ n: 1 })).toBe('{"n":1}')
    expect(toolLabel(undefined)).toBe('')
  })
})
