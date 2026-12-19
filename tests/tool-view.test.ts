import { describe, expect, it } from 'vitest'
import {
  argBlocks,
  carouselTarget,
  fence,
  langFromPath,
  readMedia,
  resultView,
  edgeFade,
  scrollEdges,
  toolIcon,
} from '../app/utils/toolView'

describe('fence', () => {
  it('is one backtick longer than the longest run', () => {
    expect(fence('a', 'ts')).toBe('```ts\na\n```')
    expect(fence('x ``` y', 'md')).toBe('````md\nx ``` y\n````')
  })
})

describe('langFromPath', () => {
  it('maps extensions', () => {
    expect(langFromPath('/a/b.ts')).toBe('typescript')
    expect(langFromPath('x.SH')).toBe('shellscript')
    expect(langFromPath('Makefile')).toBeUndefined()
  })
})

describe('argBlocks', () => {
  it('bash', () =>
    expect(argBlocks('bash', { command: 'ls', timeout: 5 })).toEqual([
      { kind: 'md', label: undefined, meta: 'timeout 5s', text: '```bash\nls\n```' },
    ]))
  it('read with range', () =>
    expect(argBlocks('read', { path: '/a.ts', offset: 10, limit: 5 })).toEqual([
      { kind: 'text', label: undefined, meta: 'lines 10–14', text: '/a.ts' },
    ]))
  it('edit: pi diff wins, else edits', () => {
    expect((argBlocks('edit', { path: '/a', edits: [] }, '+1 x')![0] as any).rows).toHaveLength(1)
    expect((argBlocks('edit', { path: '/a', edits: [{ oldText: 'a', newText: 'b' }] })![0] as any).rows).toHaveLength(2)
    expect((argBlocks('edit', { path: '/a', oldText: 'a', newText: 'b' })![0] as any).rows).toHaveLength(2)
  })
  it('write: code in the file language; file_text is malformed', () => {
    expect(argBlocks('write', { path: '/a.json', content: '{}' })).toEqual([
      { kind: 'md', label: '/a.json', meta: undefined, text: '```json\n{}\n```' },
    ])
    expect(argBlocks('write', { path: '/a', file_text: 'x' })).toBeUndefined()
  })
  it('grep/ls', () =>
    expect(argBlocks('grep', { pattern: 'x', limit: 3 })!.map((b: any) => [b.label, b.text])).toEqual([
      ['pattern', 'x'],
      ['limit', '3'],
    ]))
  it('web_search / fetch_content / get_search_content', () => {
    expect(argBlocks('web_search', { queries: ['a', 'b'] })).toEqual([{ kind: 'list', items: ['a', 'b'] }])
    expect(argBlocks('fetch_content', { url: 'u', prompt: 'p' })).toHaveLength(2)
    expect(argBlocks('get_search_content', { responseId: 'r', urlIndex: 0, findText: ['x'] })![0]).toMatchObject({
      meta: 'response r · url 0',
      items: ['x'],
    })
  })
  it('workflow_check', () => {
    const b = argBlocks('workflow_check', { executable: 'npm', args: ['run', 'my test'], reason: 'why', cwd: 'd' })!
    expect(b[0]).toMatchObject({ text: "```bash\nnpm run 'my test'\n```", meta: 'd' })
    expect(b[1]).toMatchObject({ kind: 'text', label: 'reason', text: 'why' })
    expect((argBlocks('workflow_git', { action: 'status' })![0] as any).text).toBe('```bash\ngit status\n```')
  })
  it('workflow_question', () =>
    expect(argBlocks('workflow_question', { question: 'Q', options: ['a'] })).toHaveLength(2))
  it('labelled fields', () => {
    const b = argBlocks('workflow_handoff', { mode: 'x', input: '# md', n: 1 })!
    expect(b.map((x) => x.kind)).toEqual(['text', 'md', 'md'])
  })
  it('unknown tool and bad shapes fall back', () => {
    expect(argBlocks('mystery', { a: 1 })).toBeUndefined()
    expect(argBlocks('bash', { cmd: 'ls' })).toBeUndefined()
    expect(argBlocks('bash', 'ls')).toBeUndefined()
  })
})

describe('resultView', () => {
  it('splits the trailing notice', () => {
    const r = resultView('bash', 'out\n\n[Showing lines 1-2 of 9]')
    expect(r.notice).toBe('[Showing lines 1-2 of 9]')
    expect(r.blocks).toEqual([{ kind: 'md', label: undefined, meta: undefined, text: '```\nout\n```' }])
  })
  it('read uses the file language', () =>
    expect((resultView('read', 'x', undefined, { path: '/a.py' }).blocks[0] as any).text).toBe('```python\nx\n```'))
  it('edit with a diff has no result block', () =>
    expect(resultView('edit', 'Successfully replaced', '+1 x').blocks).toEqual([]))
  it('lifts the exit code into meta', () => {
    const r = resultView('workflow_check', '["npm","test"]\nExit code: 1\n\nboom')
    expect(r.blocks[0]).toMatchObject({ label: '["npm","test"]', meta: 'exit 1', text: '```\nboom\n```' })
  })
  const args = {
    questions: [
      { id: 'a', prompt: 'A?', options: [{ label: 'x' }] },
      { id: 'b', prompt: 'B?' },
    ],
  }
  it('questionnaire answered', () => {
    expect(resultView('questionnaire', 'a: x\nb: free', undefined, args).blocks[0]).toEqual({
      kind: 'qa',
      items: [
        { q: 'A?', a: 'x', options: ['x'] },
        { q: 'B?', a: 'free' },
      ],
    })
  })
  it('questionnaire recommended option', () => {
    const rec = {
      questions: [
        { id: 'a', prompt: 'A?', options: [{ label: 'x' }, { label: 'y', recommended: true }] },
        { id: 'b', prompt: 'B?', options: [{ label: 'x' }] },
        { id: 'c', prompt: 'C?' },
      ],
    }
    expect(argBlocks('questionnaire', rec)).toEqual([
      {
        kind: 'qa',
        items: [
          { q: 'A?', options: ['x', 'y'], recommended: 'y' },
          { q: 'B?', options: ['x'] },
          { q: 'C?', options: undefined },
        ],
      },
    ])
    expect(resultView('questionnaire', 'a: x\nb: x\nc: t', undefined, rec).blocks[0]).toEqual({
      kind: 'qa',
      items: [
        { q: 'A?', a: 'x', options: ['x', 'y'], recommended: 'y' },
        { q: 'B?', a: 'x', options: ['x'] },
        { q: 'C?', a: 't' },
      ],
    })
  })
  it('questionnaire: message md, object options, multi-line answer, note', () => {
    const a = {
      message: '# Hi',
      questions: [
        {
          id: 'a',
          prompt: 'A?',
          options: [
            { label: 'x', description: 'd' },
            { label: 'y', recommended: true },
          ],
        },
        { id: 'b', prompt: 'B?' },
      ],
    }
    expect(argBlocks('questionnaire', a)).toEqual([
      { kind: 'md', text: '# Hi' },
      {
        kind: 'qa',
        items: [
          { q: 'A?', options: ['x', 'y'], recommended: 'y' },
          { q: 'B?', options: undefined },
        ],
      },
    ])
    const r = resultView('questionnaire', 'a: y\nb: one\na: two\n\nNote from the owner:\nhey\nthere', undefined, a)
    expect(r.blocks.map((b) => b.kind)).toEqual(['md', 'qa', 'text'])
    expect((r.blocks[1] as any).items.map((i: any) => i.a)).toEqual(['y', 'one\na: two'])
    expect(r.blocks[2]).toMatchObject({ label: 'Note from the owner', text: 'hey\nthere' })
    expect(resultView('questionnaire', 'Note from the owner:\nonly', undefined, a).blocks[2]).toMatchObject({
      text: 'only',
    })
  })
  it('questionnaire dismissed', () => {
    const d = 'The owner closed the questionnaire to answer in their own words; their next message is the reply.'
    const r = resultView('questionnaire', `${d}\n\nAnswered before closing:\na: x`, undefined, args)
    expect(r.blocks.map((b) => b.kind)).toEqual(['qa', 'text'])
    expect((r.blocks[0] as any).items.map((i: any) => i.a)).toEqual(['x', undefined])
    expect(r.blocks[1]).toMatchObject({ text: 'Replied in chat' })
    expect((resultView('questionnaire', d, undefined, args).blocks[0] as any).items[0].a).toBeUndefined()
  })
  it('questionnaire cancelled falls back to text', () => {
    expect(
      resultView('questionnaire', 'User cancelled at question "b" (2/2). Answers so far:\na: x', undefined, args)
        .blocks[0]!.kind,
    ).toBe('text')
  })
})

describe('chat tools', () => {
  it('send_chat args: token then text', () => {
    expect(argBlocks('send_chat', { chat: 'abc', text: 'hi' })).toEqual([
      { kind: 'md', label: 'to', text: '<#chat:abc>' },
      { kind: 'md', text: 'hi' },
    ])
  })
  it('send_chat token-form chat is not double-wrapped', () => {
    expect(argBlocks('send_chat', { chat: '<#chat:abc>', text: 'hi' })?.[0]).toEqual({
      kind: 'md',
      label: 'to',
      text: '<#chat:abc>',
    })
  })
  it('send_chat list:false still shows to/text', () => {
    expect(argBlocks('send_chat', { chat: 'abc', text: 'hi', list: false })).toHaveLength(2)
  })
  it('send_chat list falls back', () => expect(argBlocks('send_chat', { list: true })).toBeUndefined())
  it('results are md with hard breaks', () => {
    expect(resultView('send_chat', 'a\nb').blocks).toEqual([{ kind: 'md', text: 'a  \nb' }])
    expect(resultView('new_chat', 'Started <#chat:x>').blocks[0]!.kind).toBe('md')
    expect(resultView('list_chats', '- <#chat:x> a\n- <#chat:y> b').blocks).toEqual([
      { kind: 'md', text: '- <#chat:x> a  \n- <#chat:y> b' },
    ])
  })
})

describe('toolIcon / scrollEdges', () => {
  it('icons', async () => {
    const { icons } = await import('@iconify-json/lucide')
    for (const n of [
      'bash',
      'read',
      'edit',
      'write',
      'grep',
      'find',
      'ls',
      'web_search',
      'fetch_content',
      'get_search_content',
      'subagent',
      'questionnaire',
      'workflow_question',
      'send_chat',
      'new_chat',
      'list_targets',
      'list_chats',
      'workflow_git',
      'workflow_check',
      'nope',
    ]) {
      const i = toolIcon(n).replace('i-lucide-', '')
      expect(icons.icons[i] ?? icons.aliases?.[i], i).toBeTruthy()
    }
    expect(toolIcon('nope')).toBe('i-lucide-wrench')
  })
  it('scrollEdges', () => {
    expect(scrollEdges(0, 1000, 400)).toEqual({ start: true, end: false })
    expect(scrollEdges(300, 1000, 400)).toEqual({ start: false, end: false })
    expect(scrollEdges(599.5, 1000, 400)).toEqual({ start: false, end: true })
    expect(scrollEdges(0, 400, 400)).toEqual({ start: true, end: true })
  })
})

describe('edgeFade', () => {
  it('ramps from 0 at the edge to 32px', () => {
    expect(edgeFade(0)).toBe(0)
    expect(edgeFade(1)).toBe(0)
    expect(edgeFade(49)).toBe(16)
    expect(edgeFade(97)).toBe(32)
    expect(edgeFade(500)).toBe(32)
    expect(edgeFade(-3)).toBe(0)
    expect(edgeFade(0.33)).toBe(0)
  })
})

describe('readMedia', () => {
  const r = (path: string, extra = {}) =>
    readMedia({ name: 'read', args: { path }, result: 'Read image file', ...extra })
  it('finished image/pdf reads', () => {
    expect(r('/a/b.PNG')).toBe('/a/b.PNG')
    expect(r('doc.pdf')).toBe('doc.pdf')
  })
  it('not text, video, errors, running or other tools', () => {
    expect(r('a.ts')).toBe('')
    expect(r('a.mp4')).toBe('')
    expect(r('a.png', { isError: true })).toBe('')
    expect(r('a.png', { result: undefined })).toBe('')
    expect(readMedia({ name: 'edit', args: { path: 'a.png' }, result: 'ok' })).toBe('')
  })
})

describe('carouselTarget', () => {
  const cards = [0, 108, 216, 324, 432].map((start) => ({ start, end: start + 100 }))
  it('sm+: fits a cut card first, then pages with the edge flush', () => {
    expect(carouselTarget(cards, 0, 266, 1)).toBe(50)
    expect(carouselTarget(cards, 50, 266, 1)).toBe(266)
    expect(carouselTarget(cards, 266, 266, -1)).toBe(216)
    expect(carouselTarget(cards, 216, 266, -1)).toBe(0)
  })
  it('phone: one card per page', () => {
    expect(carouselTarget(cards, 0, 125, 1)).toBe(83)
    expect(carouselTarget(cards, 83, 125, 1)).toBe(191)
  })
  it('tolerates fractional input', () => expect(carouselTarget(cards, 49.6, 266, 1)).toBe(266))
  it('stays put at the ends', () => {
    expect(carouselTarget(cards, 266, 266, 1)).toBe(266)
    expect(carouselTarget(cards, 0, 266, -1)).toBe(0)
  })
})
