import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  canonTable,
  codeDecorations,
  composerExtensions,
  composerProps,
  fenceLanguage,
  loadLang,
  mentionDecorations,
  pasteText,
  shiftEnterKeydown,
  tableFromLines,
  toDoc,
  toMarkdown,
} from '../app/utils/composer-editor'

// @tiptap/markdown and starter-kit aren't direct deps: resolve them through @nuxt/ui, like the editor does
const req = createRequire(realpathSync(`${process.cwd()}/node_modules/@nuxt/ui/package.json`))
const { Editor } = req('@tiptap/core') as typeof import('@tiptap/core')
const { Markdown } = req('@tiptap/markdown')
const { StarterKit } = req('@tiptap/starter-kit')

const calls: string[] = []
// No DOM in node tests: the editor runs headless on JSON content, which is all these tests need.
const make = (md = '', onDequeue?: () => boolean) => {
  const e = new Editor({
    extensions: [
      Markdown.configure({ markedOptions: composerProps.markdown.markedOptions }),
      StarterKit.configure(composerProps.starterKit),
      ...composerExtensions({ onSubmit: () => calls.push('submit'), onHistory: (d) => calls.push(d), onDequeue }),
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  })
  if (md) e.commands.setContent(toDoc(md, (e as any).markdown))
  return e
}
const editor = make()
const m = (editor as any).markdown
const UUID = '11111111-2222-3333-4444-555555555555'
const P = `/tmp/piano-${UUID}/my_file.png`
const roundTrip = (md: string) => toMarkdown(m, toDoc(md, m))

describe('quote reply', () => {
  it('multi-line quote is a blockquote and round-trips', () => {
    const md = '> a\n> b\n\n'
    expect(toDoc(md, m).content?.[0]?.type).toBe('blockquote')
    expect(roundTrip(md).trimEnd()).toBe(md.trimEnd())
  })
})

describe('exact round trips', () => {
  it.each([
    'plain text',
    `see ${P} now`,
    'a_b_c and my_file.png',
    '<div>x</div> & more',
    '[x] and [name.ext]',
    'back\\slash \\* star',
    'line one\nline two\nline three',
    '**bold** *italic* ~~strike~~ `code`',
    '```ts\nconst a_b = 1 < 2\n```',
    '> quote',
    '- a\n- b',
    '1. a\n2. b',
    '[link](https://example.com)',
    '# Heading',
    '- [ ] todo\n  - [x] nested done\n- [x] done',
    '| a | b |\n| --- | --- |\n| 1 | 2 |',
    'text before\n\n| a | b |\n| :-- | --: |\n| 1 | 2 |\n\ntext after',
    '| a | b |\n| --- | --- |\n| `x|y` | 2 |',
  ])('%j', (md) => {
    expect(canonTable(roundTrip(md))).toBe(canonTable(md))
  })

  it('path inside inline code stays text', () => {
    const md = `\`${P}\``
    expect(JSON.stringify(toDoc(md, m))).not.toContain('attachment')
    expect(roundTrip(md)).toBe(md)
  })

  it('chat token becomes a chatRef and round-trips', () => {
    for (const md of ['ask <#chat:abc-1> now', '**see** <#chat:abc-1>', 'a<#chat:x>b\nline']) {
      expect(JSON.stringify(toDoc(md, m))).toContain('"type":"chatRef"')
      expect(roundTrip(md)).toBe(md)
    }
    expect(JSON.stringify(toDoc('<#chat:../x>', m))).not.toContain('chatRef')
  })

  it('bare path becomes an attachment', () => {
    expect(JSON.stringify(toDoc(`a ${P} b`, m))).toContain('"type":"attachment"')
    expect(JSON.stringify(toDoc(`a${P}`, m))).not.toContain('"type":"attachment"')
  })

  it('fence language is kept', () => {
    expect(toDoc('```json\n{}\n```', m).content![0]).toMatchObject({ type: 'codeBlock', attrs: { language: 'json' } })
    expect(fenceLanguage('```json')).toBe('json')
    expect(fenceLanguage('```')).toBe('')
    expect(fenceLanguage('``` x')).toBeNull()
  })
})

describe('literal fallback round trips', () => {
  it.each([
    'text[^1]\n\n[^1]: note',
    '_i_ and *x*',
    '&amp; stays',
    '    indented code',
    'para\n| a | b |\n| - | - |\n| 1 | 2 |',
    `a ${P}\n&amp;`,
  ])('%j', (md) => {
    expect(roundTrip(md)).toBe(md)
  })

  it('uses one paragraph with hard breaks', () => {
    const doc = toDoc('    indented\nx', m)
    expect(doc.content).toHaveLength(1)
    expect(doc.content![0]!.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text'])
  })
})

describe('tables', () => {
  it('drops trailing empty rows but keeps the header', () => {
    const md = '| a | b |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n|  |  |'
    const out = (t: string) => toMarkdown(m, m.parse(t))
    expect(out(md)).toBe('| a   | b   |\n| --- | --- |\n| 1   | 2   |')
    expect(out('| a | b |\n| --- | --- |\n|  |  |')).toBe('| a   | b   |\n| --- | --- |')
  })
})

describe('tableFromLines', () => {
  const ok = (lines: string[]) => expect(tableFromLines(lines, m)).toMatchObject({ table: { type: 'table' } })
  const bad = (lines: string[]) => expect(tableFromLines(lines, m)).toBe('invalid')
  const no = (lines: string[]) => expect(tableFromLines(lines, m)).toBeNull()

  it('accepts', () => {
    ok(['| a | b |', '| - | - |'])
    ok(['a | b', '--- | ---', '1 | 2'])
    ok(['|a|b|', '|-|-|'])
    ok(['| a | b |', '| :-- | --: |', '| 1 | 2 |'])
    ok(['| a | b |', '| --- | --- |', '| `x|y` | 2 |'])
    expect(tableFromLines(['text', '| a | b |', '| - | - |'], m)).toMatchObject({ before: ['text'] })
  })
  it('rejects shapes that are not tables', () => {
    no(['| a | b |'])
    no(['a | b', '---'])
    no(['text', 'no pipe'])
  })
  it('flags tables that cannot hold what was typed', () => {
    bad(['| a | b |', '| - |'])
    bad(['| a | b |', '| - | - |', '| 1 | 2 | 3 |'])
    bad(['| a | b |', '| - | - | - |'])
  })
  it('a row with fewer cells is flagged: padding the cell would change what was typed', () => {
    bad(['| a | b |', '| - | - |', '| 1 |'])
  })
  it('a prose line with a pipe before the table is kept as prose', () => {
    expect(tableFromLines(['compare a | b:', '| h | i |', '| - | - |'], m)).toMatchObject({
      before: ['compare a | b:'],
      table: { type: 'table' },
    })
  })
})

describe('keys', () => {
  const e0 = make()
  const key = (e: InstanceType<typeof Editor>, k: string) => {
    const exts = e.extensionManager.extensions.find((x) => x.name === 'composerKeys')!
    const sc = (exts.config as any).addKeyboardShortcuts.call({ ...exts, editor: e, options: exts.options })
    return sc[k]({ editor: e })
  }

  it('Enter submits on plain text', () => {
    calls.length = 0
    const e = make('hello')
    e.commands.selectTextblockEnd()
    expect(key(e, 'Enter')).toBe(true)
    expect(calls).toEqual(['submit'])
  })

  it('Enter at the end of table lines makes a table with an empty body row', () => {
    calls.length = 0
    const e = make()
    e.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'intro' },
            { type: 'hardBreak' },
            { type: 'text', text: '| a | b |' },
            { type: 'hardBreak' },
            { type: 'text', text: '| - | - |' },
          ],
        },
      ],
    })
    e.commands.selectTextblockEnd()
    key(e, 'Enter')
    expect(calls).toEqual([])
    const types = e.getJSON().content!.map((n) => n.type)
    expect(types).toEqual(['paragraph', 'table'])
    expect(e.getJSON().content![1]!.content).toHaveLength(2)
    expect(e.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(e.state.selection.$from.node(-1).type.name).toBe('tableCell')
  })

  it('Enter on a malformed table inserts a break instead of submitting', () => {
    calls.length = 0
    const e = make()
    e.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '| a | b |' },
            { type: 'hardBreak' },
            { type: 'text', text: '| - | - |' },
            { type: 'hardBreak' },
            { type: 'text', text: '| 1 | 2 | 3 |' },
          ],
        },
      ],
    })
    e.commands.selectTextblockEnd()
    key(e, 'Enter')
    expect(calls).toEqual([])
    expect(JSON.stringify(e.getJSON())).toContain('hardBreak')
    expect(e.getJSON().content![0]!.type).toBe('paragraph')
  })

  it('Enter on a fence line opens a code block', () => {
    const e = make()
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '```ts' }] }] })
    e.commands.selectTextblockEnd()
    key(e, 'Enter')
    expect(e.getJSON().content![0]).toMatchObject({ type: 'codeBlock', attrs: { language: 'ts' } })
  })

  it('ArrowUp/Down only at the doc ends', () => {
    calls.length = 0
    const e = make('one\n\ntwo')
    e.commands.setTextSelection(1)
    expect(key(e, 'ArrowUp')).toBe(true)
    expect(key(e, 'ArrowDown')).toBe(false)
    e.commands.setTextSelection(e.state.doc.content.size - 1)
    expect(key(e, 'ArrowDown')).toBe(true)
    expect(key(e, 'ArrowUp')).toBe(false)
    expect(calls).toEqual(['up', 'down'])
  })

  it('Alt-ArrowUp is handled only when onDequeue returns true', () => {
    expect(key(make(), 'Alt-ArrowUp')).toBe(false)
    expect(
      key(
        make('', () => false),
        'Alt-ArrowUp',
      ),
    ).toBe(false)
    expect(
      key(
        make('', () => true),
        'Alt-ArrowUp',
      ),
    ).toBe(true)
  })

  it('Ctrl+C (not Cmd) is bound to clear', () => {
    // clearContent needs a DOM to run; here only the binding is checked
    const chat = e0.extensionManager.extensions.find((x) => x.name === 'composerKeys')!
    const keys = Object.keys(
      (chat.config as any).addKeyboardShortcuts.call({ ...chat, editor: e0, options: chat.options }),
    )
    expect(keys).toContain('Ctrl-c')
    expect(keys).not.toContain('Mod-c')
  })

  it('Shift+Enter in a table does nothing; elsewhere breaks', () => {
    const e = make('| a | b |\n| - | - |\n| 1 | 2 |')
    e.commands.selectTextblockEnd()
    expect(key(e, 'Shift-Enter')).toBe(true)
    expect(JSON.stringify(e.getJSON())).not.toContain('hardBreak')
    const p = make('x')
    p.commands.selectTextblockEnd()
    key(p, 'Shift-Enter')
    expect(JSON.stringify(p.getJSON())).toContain('hardBreak')
  })
})

describe('Shift+Enter DOM keydown (iOS)', () => {
  it('Shift+Enter adds a hard break; plain Enter is left alone', () => {
    const e = make('x')
    e.commands.selectTextblockEnd()
    const run = (shiftKey: boolean) =>
      shiftEnterKeydown(e)(null, { key: 'Enter', shiftKey, preventDefault() {} } as KeyboardEvent)
    expect(run(false)).toBe(false)
    expect(JSON.stringify(e.getJSON())).not.toContain('hardBreak')
    expect(run(true)).toBe(true)
    expect(JSON.stringify(e.getJSON())).toContain('hardBreak')
  })
})

describe('escaping patch', () => {
  it('serializes text unescaped through the live editor', () => {
    const e = make()
    e.commands.setContent({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'my_file.png <div> & *x* [y] \\' }] }],
    })
    expect((e as any).getMarkdown().trim()).toBe('my_file.png <div> & *x* [y] \\')
  })
})

describe('autolink', () => {
  it('a typed URL stays raw', () => {
    const e = make()
    e.commands.insertContent({ type: 'text', text: 'see https://example.com ' })
    expect(JSON.stringify(e.getJSON())).not.toContain('"link"')
    expect((e as any).getMarkdown().trim()).toBe('see https://example.com')
    expect(e.extensionManager.extensions.find((x) => x.name === 'link')!.options).toMatchObject({
      autolink: false,
      linkOnPaste: false,
    })
  })
})

describe('pasteText', () => {
  const paste = (e: InstanceType<typeof Editor>, text: string) => {
    const ev = { clipboardData: { getData: () => text, files: [] }, preventDefault() {} } as unknown as ClipboardEvent
    pasteText(e as any)(null, ev)
  }
  const doc = (...content: any[]) => ({ type: 'doc', content })

  it('mid-paragraph paste does not split', () => {
    const e = make()
    e.commands.setContent(doc({ type: 'paragraph', content: [{ type: 'text', text: 'hello there' }] }))
    e.commands.setTextSelection(7)
    paste(e, 'big ')
    expect(e.getJSON().content).toHaveLength(1)
    expect(e.getText()).toBe('hello big there')
  })

  it('multi-line code stays inside a code block', () => {
    const e = make()
    e.commands.setContent(doc({ type: 'codeBlock', content: [{ type: 'text', text: 'ab' }] }))
    e.commands.setTextSelection(2)
    paste(e, 'x\n\ny')
    expect(e.getJSON().content).toHaveLength(1)
    expect(e.getJSON().content![0]).toMatchObject({ type: 'codeBlock' })
    expect(e.state.doc.textContent).toBe('ax\n\nyb')
  })

  it('`*z*` next to inline code stays in one paragraph', () => {
    const e = make()
    e.commands.setContent(doc({ type: 'paragraph', content: [{ type: 'text', text: 'c', marks: [{ type: 'code' }] }] }))
    e.commands.setTextSelection(2)
    paste(e, '*z*')
    expect(e.getJSON().content).toHaveLength(1)
  })
})

describe('code highlighting', () => {
  it('colors a ```json block once its grammar loads, and leaves plain blocks alone', async () => {
    const e = make('```json\n{"a": 1}\n```\n\n```\nplain\n```')
    const asked: string[] = []
    expect(codeDecorations(e.state.doc, (l) => asked.push(l))).toEqual([])
    expect(asked).toEqual(['json'])
    expect(await loadLang('json')).toBe(true)
    expect(await loadLang('nope-lang')).toBe(false)
    const d = codeDecorations(e.state.doc) as any[]
    expect(d.map((x) => e.state.doc.textBetween(x.from, x.to)).join('')).toBe('{"a": 1}')
    expect(d.every((x) => x.to < e.state.doc.child(0).nodeSize)).toBe(true)
    expect(d[0].attrs.style).toContain('--shiki-dark')
  })
})

describe('mentionDecorations', () => {
  const known = (n: string) => ['piano', 'my repo'].includes(n.toLowerCase())
  const marked = (md: string) => {
    const doc = make(md).state.doc
    return mentionDecorations(doc, known).map((d) => doc.textBetween(d.from, d.to))
  }
  it('marks known mentions, not in inline code', () => {
    expect(marked('ask @piano and @"My repo" `@piano`')).toEqual(['@piano', '@"My repo"'])
  })
  it('skips code blocks', () => {
    expect(marked('```\n@piano\n```')).toEqual([])
  })
})
