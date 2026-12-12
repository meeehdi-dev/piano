import { describe, expect, it } from 'vitest'
import { subagentSteps } from '../app/utils/subagentArgs'

describe('subagentSteps', () => {
  it('single', () =>
    expect(subagentSteps({ agent: 'a', task: 't', cwd: '/x' })).toEqual([{ agent: 'a', task: 't', mode: undefined }]))
  it('tasks', () =>
    expect(
      subagentSteps({
        tasks: [
          { agent: 'a', task: 't' },
          { agent: 'b', task: 'u' },
        ],
      })?.map((s) => s.mode),
    ).toEqual(['parallel', 'parallel']))
  it('chain keeps {previous} verbatim', () => {
    const s = subagentSteps({
      chain: [
        { agent: 'a', task: 't' },
        { agent: 'b', task: 'use {previous}' },
      ],
    })
    expect(s?.map((x) => x.mode)).toEqual(['chain step 1', 'chain step 2'])
    expect(s?.[1]?.task).toBe('use {previous}')
  })
  it('unknown shape', () => {
    expect(subagentSteps({ foo: 1 })).toBeUndefined()
    expect(subagentSteps({ tasks: [{ agent: 'a' }] })).toBeUndefined()
    expect(subagentSteps('x')).toBeUndefined()
  })
})
