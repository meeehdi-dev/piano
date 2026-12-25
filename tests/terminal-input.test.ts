import { expect, it } from 'vitest'
import type { TerminalInput } from '../shared/types/chat'
import { ignoreCtrlD, linkToOpen, terminalInput } from '../app/utils/terminalInput'

/** A POST that stays open until `next()`. */
const fake = () => {
  const bodies: TerminalInput[] = []
  const waiting: Array<{ ok: () => void; fail: (e: Error) => void }> = []
  const errors: unknown[] = []
  let size = { cols: 80, rows: 24 }
  const input = terminalInput(
    (body) => {
      bodies.push(body)
      return new Promise<void>((ok, fail) => waiting.push({ ok, fail }))
    },
    () => size,
    (e) => errors.push(e),
  )
  const settle = () => new Promise((r) => setTimeout(r))
  return {
    input,
    bodies,
    errors,
    resizeTo: (cols: number, rows: number) => (size = { cols, rows }),
    next: async () => (waiting.shift()!.ok(), await settle()),
    fail: async () => (waiting.shift()!.fail(new Error('offline')), await settle()),
  }
}

it('sends one POST at a time, joins waiting keys, with the size at send time', async () => {
  const f = fake()
  f.input.send('l')
  f.input.send('s')
  f.input.send('\r')
  expect(f.bodies).toEqual([{ data: 'l', cols: 80, rows: 24 }])
  f.resizeTo(100, 30)
  await f.next()
  expect(f.bodies[1]).toEqual({ data: 's\r', cols: 100, rows: 30 })
})

it('sends a size alone', async () => {
  const f = fake()
  f.input.resize()
  expect(f.bodies).toEqual([{ data: '', cols: 80, rows: 24 }])
  await f.next()
  expect(f.bodies).toHaveLength(1)
})

it('splits a paste over 1 MiB into parts of at most 1 MiB and loses nothing', async () => {
  const f = fake()
  // 3 bytes per unit, then surrogate pairs that straddle a part boundary
  const paste = '€'.repeat(500_000) + 'a' + '😀'.repeat(400_000)
  f.input.send(paste)
  let sent = 0
  while (sent < f.bodies.length) {
    sent = f.bodies.length
    await f.next()
  }
  expect(f.bodies.length).toBeGreaterThan(1)
  for (const b of f.bodies) {
    expect(Buffer.byteLength(b.data)).toBeLessThanOrEqual(1_048_576)
    expect(b.data.isWellFormed()).toBe(true)
  }
  expect(f.bodies.map((b) => b.data).join('') === paste).toBe(true)
})

it('drops waiting keys after a failed POST and keeps working', async () => {
  const f = fake()
  f.input.send('a')
  f.input.send('rm x\r')
  await f.fail()
  expect(f.errors).toHaveLength(1)
  expect(f.bodies).toHaveLength(1)
  f.input.send('b')
  expect(f.bodies[1]!.data).toBe('b')
})

it('close drops what waits', async () => {
  const f = fake()
  f.input.send('a')
  f.input.send('b')
  f.input.close()
  await f.next()
  expect(f.bodies).toHaveLength(1)
})

it('ignores Ctrl+D on key repeat and for 1 s after the shell ended', () => {
  expect(ignoreCtrlD(true, 0, 50_000)).toBe(true)
  expect(ignoreCtrlD(false, 50_000, 50_999)).toBe(true)
  expect(ignoreCtrlD(false, 50_000, 51_000)).toBe(false)
  expect(ignoreCtrlD(false, 0, 50_000)).toBe(false)
})

it('opens http(s) links only, with Cmd for a mouse and with a plain tap', () => {
  expect(linkToOpen('https://example.com/a?b=1', true, 'mouse')).toBe('https://example.com/a?b=1')
  expect(linkToOpen('http://example.com/', false, 'mouse')).toBeUndefined()
  expect(linkToOpen('http://example.com/', false, 'touch')).toBe('http://example.com/')
  for (const uri of ['javascript:alert(1)', 'java\nscript:alert(1)', 'file:///etc/passwd', '/api/chats', 'not a url'])
    expect(linkToOpen(uri, true, 'touch')).toBeUndefined()
})
