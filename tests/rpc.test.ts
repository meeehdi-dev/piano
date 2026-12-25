import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ensureHost, hostClient } from '../server/utils/piHost'
import { makePi, stripAnsi } from '../server/services/Pi'
import { LineSplitter, RpcClient } from '../server/utils/rpc'
import { thinkingLevels } from '../server/utils/thinking'

const FAKE = join(__dirname, 'fixtures/fake-pi.mjs')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean | Promise<boolean>, ms = 3000) => {
  const t = Date.now()
  while (!(await f())) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await sleep(10)
  }
}

const rig = (extra: Record<string, unknown> = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'piano-rpc-')))
  const logFile = join(dir, 'log.jsonl')
  const cwd = join(dir, 'cwd')
  mkdirSync(cwd)
  const pi = makePi({
    piBin: FAKE,
    agentDir: dir,
    idleMs: 150,
    env: {
      ...process.env,
      FAKE_PI_LOG: logFile,
      FAKE_PI_DIR: dir,
      HERDR_ENV: '1',
      HERDR_PANE_ID: 'x',
      OSC7577_TOKEN: 'secret',
      NODE_ENV: 'production',
      PORT: '3000',
      HOST: '127.0.0.1',
      NITRO_PORT: '1',
      NUXT_FOO: 'x',
    },
    trust: { check: async (c) => ({ required: false, cwd: c }) },
    ...extra,
  })
  const log = () =>
    readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  return { dir, cwd, pi, log }
}

describe('thinkingLevels', () => {
  it('table', () => {
    expect(thinkingLevels({ reasoning: false })).toEqual(['off'])
    expect(thinkingLevels({ reasoning: true })).toEqual(['off', 'minimal', 'low', 'medium', 'high'])
    expect(thinkingLevels({ reasoning: true, thinkingLevelMap: { minimal: null, xhigh: 'xhigh', max: null } })).toEqual(
      ['off', 'low', 'medium', 'high', 'xhigh'],
    )
    expect(thinkingLevels({ reasoning: true, thinkingLevelMap: { max: 'max', xhigh: 'xhigh' } }).slice(-2)).toEqual([
      'xhigh',
      'max',
    ])
  })
})

describe('LineSplitter', () => {
  it('splits on LF only, handles CRLF and chunk boundaries', () => {
    const s = new LineSplitter()
    expect(s.push(Buffer.from('{"a":"x\u2028y"}\r\n{"b"'))).toEqual(['{"a":"x\u2028y"}'])
    expect(s.push(Buffer.from(':1}\n'))).toEqual(['{"b":1}'])
  })
  it('does not break a multi-byte char across chunks', () => {
    const s = new LineSplitter()
    const b = Buffer.from('é\n')
    expect(s.push(b.subarray(0, 1))).toEqual([])
    expect(s.push(b.subarray(1))).toEqual(['é'])
  })
})

describe('RpcClient', () => {
  it('correlates out-of-order responses by id', async () => {
    const { cwd } = rig()
    const c = new RpcClient(spawn(FAKE, [], { cwd, stdio: 'pipe' }))
    const [slow, fast] = await Promise.all([c.request({ type: 'slow' }), c.request({ type: 'fast' })])
    expect([slow, fast]).toEqual(['slow', 'fast'])
    await c.close()
  })
  it('rejects pending requests on crash', async () => {
    const { cwd } = rig()
    const c = new RpcClient(
      spawn(FAKE, [], { cwd, stdio: 'pipe', env: { ...process.env, FAKE_PI_CRASH_ON_START: '1' } }),
    )
    await expect(c.request({ type: 'get_state' })).rejects.toThrow(/exited.*boom/)
  })
})

describe('new_chat wiring', () => {
  const T = [{ id: 'general', label: 'General', kind: 'agent', cwd: '/c' }]
  const nc = { ext: { extension: '/x/piano.ts', targets: async () => T } }
  const send = (r: ReturnType<typeof rig>, file: string, json?: string) =>
    r.pi.send(file, r.cwd, json ? `newchat:${json}` : 'newchat')
  const replies = (r: ReturnType<typeof rig>) =>
    r.log().filter((l) => l.kind === 'cmd' && l.type === 'extension_ui_response')

  it('pooled spawn gets -e and PIANO_TARGETS; fork and models do not', async () => {
    const r = rig(nc)
    await r.pi.start({ cwd: r.cwd, text: 'hi' })
    await r.pi.models()
    writeFileSync(
      join(r.dir, 'src.jsonl'),
      JSON.stringify({ type: 'session', version: 3, id: 'x', timestamp: '2026-01-01T00:00:00.000Z', cwd: r.cwd }) +
        '\n',
    )
    await r.pi.fork({ cwd: r.cwd, source: join(r.dir, 'src.jsonl') })
    const [pooled, models, fork] = r.log().filter((l) => l.kind === 'start')
    expect(pooled.argv).toEqual(['--mode', 'rpc', '-e', '/x/piano.ts'])
    expect(pooled.env).toContain('PIANO_TARGETS')
    for (const s of [models, fork]) {
      expect(s.argv).not.toContain('-e')
      expect(s.env).not.toContain('PIANO_TARGETS')
    }
    await r.pi.closeAll()
  })

  it('without the option nothing changes', async () => {
    const r = rig()
    await r.pi.start({ cwd: r.cwd, text: 'hi' })
    expect(r.log().find((l) => l.kind === 'start').argv).toEqual(['--mode', 'rpc'])
    await r.pi.closeAll()
  })

  it('piano:targets is answered with the list; piano:new_chat goes to the handler, no dialog', async () => {
    const r = rig(nc)
    const file = '/tmp/nc/s.jsonl'
    const calls: any[] = []
    r.pi.setPianoHandler(async (caller, title, ph) => {
      calls.push([caller, title, ph])
      return { reply: { id: 'new1' } }
    })
    await send(r, file, '{"target":"general","prompt":"p"}')
    await until(() => replies(r).length === 2)
    expect(replies(r).find((l) => l.id === 'nt1')).toMatchObject({ value: JSON.stringify(T) })
    expect(calls).toEqual([[{ file, cwd: r.cwd }, 'piano:new_chat', '{"target":"general","prompt":"p"}']])
    expect(JSON.parse(replies(r).find((l) => l.id === 'nc1').value)).toEqual({ id: 'new1' })
    expect(r.pi.live(file).dialogs).toEqual([])
    await until(() => r.pi.live(file).status === 'idle')
    await r.pi.closeAll()
  })
})

describe('questionnaire wiring', () => {
  const qs = {
    message: '## Context',
    questions: [
      {
        id: 'a',
        prompt: 'A?',
        options: [
          { label: 'x', description: 'why' },
          { label: 'y', recommended: true },
        ],
      },
      { id: 'b', prompt: 'B?' },
    ],
  }
  const got = (r: ReturnType<typeof rig>) => r.log().find((l) => l.kind === 'got' && l.id === 'qn1')?.response

  it('pooled spawn gets PIANO_UI', async () => {
    const r = rig()
    await r.pi.start({ cwd: r.cwd, text: 'hi' })
    expect(r.log().find((l) => l.kind === 'start').env).toContain('PIANO_UI')
    await r.pi.closeAll()
  })

  it('valid → one card with parsed questions; the answer goes back', async () => {
    const r = rig()
    const file = '/tmp/qn/s.jsonl'
    await r.pi.send(file, r.cwd, `questionnaire:${JSON.stringify(qs)}`)
    await until(() => r.pi.live(file).dialogs.length === 1)
    const d = r.pi.live(file).dialogs[0]!
    expect(d).toMatchObject({ requestId: 'qn1', method: 'input', title: 'Questionnaire' })
    expect(d.questionnaire).toEqual({
      questions: [
        {
          id: 'a',
          prompt: 'A?',
          options: [
            { label: 'x', description: 'why' },
            { label: 'y', recommended: true },
          ],
          allowOther: true,
        },
        { id: 'b', prompt: 'B?', allowOther: false },
      ],
    })
    // dismiss value with partial answers goes back unchanged
    const value = JSON.stringify({ answers: [{ id: 'a', answer: 'x', custom: false }], note: 'n', dismissed: true })
    await r.pi.answerDialog(file, { requestId: 'qn1', value })
    await until(() => got(r))
    expect(got(r).value).toBe(value)
    await r.pi.closeAll()
  })

  it.each([
    ['not json'],
    [JSON.stringify({ questions: [] })],
    [
      JSON.stringify({
        questions: [
          { id: 'a', prompt: 'x' },
          { id: 'a', prompt: 'y' },
        ],
      }),
    ],
  ])('invalid %s → error reply, no card', async (json) => {
    const r = rig()
    const file = '/tmp/qn/s2.jsonl'
    await r.pi.send(file, r.cwd, `questionnaire:${json}`)
    await until(() => got(r))
    expect(JSON.parse(got(r).value)).toEqual({ error: 'invalid questionnaire' })
    expect(r.pi.live(file).dialogs).toEqual([])
    await r.pi.closeAll()
  })
})

describe('send_chat wiring', () => {
  const ext = { ext: { extension: '/x/piano.ts', targets: async () => [] } }
  const got = (r: ReturnType<typeof rig>, id: string) => r.log().find((l) => l.kind === 'got' && l.id === id)?.response
  const answer = (r: ReturnType<typeof rig>, id: string) => JSON.parse(got(r, id).value)

  it('the handler gets the caller; its reply is sent back', async () => {
    const r = rig(ext)
    const calls: any[] = []
    r.pi.setPianoHandler(async (caller, title, ph) => {
      calls.push([caller, title, ph])
      return { reply: { ok: true } }
    })
    const { sessionFile } = await r.pi.start({ cwd: r.cwd, text: 'sendchat:{"chat":"x","text":"hi"}' })
    await until(() => !!got(r, 'sc1'))
    expect(calls).toEqual([[{ file: sessionFile, cwd: r.cwd }, 'piano:send_chat', '{"chat":"x","text":"hi"}']])
    expect(answer(r, 'sc1')).toEqual({ ok: true })
    expect(r.pi.live(sessionFile).dialogs).toEqual([])
    await r.pi.closeAll()
  })

  it('no handler → unavailable', async () => {
    const r = rig(ext)
    await r.pi.start({ cwd: r.cwd, text: 'sendchat:{}' })
    await until(() => !!got(r, 'sc1'))
    expect(answer(r, 'sc1')).toEqual({ error: 'unavailable' })
    await r.pi.closeAll()
  })

  it('a confirm becomes a card', async () => {
    const r = rig(ext)
    const sendChat = { chat: 'x', title: 'T', place: 'General', text: 'hi' }
    r.pi.setPianoHandler(async () => ({ confirm: { title: 'Send to "T"', sendChat } }))
    const { sessionFile } = await r.pi.start({ cwd: r.cwd, text: 'sendchat:{}' })
    await until(() => r.pi.live(sessionFile).dialogs.length === 1)
    expect(r.pi.live(sessionFile).dialogs[0]).toMatchObject({
      requestId: 'sc1',
      method: 'confirm',
      title: 'Send to "T"',
      sendChat,
    })
    await r.pi.answerDialog(sessionFile, { requestId: 'sc1', cancelled: true })
    await r.pi.closeAll()
  })

  it('piano:chats is answered without a card and does not block', async () => {
    const r = rig(ext)
    r.pi.setPianoHandler(async (_c, title) => ({ reply: [{ id: 'a', title }] }))
    const { sessionFile } = await r.pi.start({ cwd: r.cwd, text: 'listchats' })
    await until(() => !!got(r, 'lc1'))
    expect(answer(r, 'lc1')).toEqual([{ id: 'a', title: 'piano:chats' }])
    expect(r.pi.live(sessionFile).dialogs).toEqual([])
    await until(() => r.pi.live(sessionFile).status === 'idle')
    await r.pi.closeAll()
  })

  it('send(..., followUp) while running sends streamingBehavior followUp', async () => {
    const r = rig({ idleMs: 10_000 })
    const { sessionFile } = await r.pi.start({ cwd: r.cwd, text: 'hold' })
    await r.pi.send(sessionFile, r.cwd, 'later', 'followUp')
    expect(r.log().find((l) => l.type === 'prompt' && l.message === 'later').streamingBehavior).toBe('followUp')
    await r.pi.abort(sessionFile)
    await r.pi.closeAll()
  })
})

describe('Pi pool', () => {
  it('start: argv, env stripped, U+2028 intact, tool + settle, idle close', async () => {
    const { pi, cwd, log } = rig()
    const r = await pi.start({ cwd, text: 'hi tool' })
    expect(r.sessionId).toBe('sid-1')
    expect(r.disposition).toBe('started')
    const start = log().find((l) => l.kind === 'start')
    expect(start.argv).toEqual(['--mode', 'rpc'])
    expect(start.cwd).toBe(cwd)
    expect(
      start.env.some(
        (k: string) => /^(HERDR_|NITRO_|NUXT_)/.test(k) || ['OSC7577_TOKEN', 'NODE_ENV', 'PORT', 'HOST'].includes(k),
      ),
    ).toBe(false)
    expect(start.env).toContain('PATH')
    const seen: any[] = []
    pi.subscribe(r.sessionFile, (e) => e.type === 'live' && seen.push(e.live))
    await until(() => pi.live(r.sessionFile).status === 'idle' && seen.length > 0)
    expect(seen.some((l) => l.text === 'a\u2028b')).toBe(true)
    expect(seen.some((l) => l.tools[0]?.result === 'ok')).toBe(true)
    expect(pi.has(r.sessionFile)).toBe(true)
    await until(() => !pi.has(r.sessionFile)) // 150 ms idle close after agent_settled
    expect(pi.live(r.sessionFile).status).toBe('idle')
  })

  it('subagent: live partial + agents, partial cleared and agents finalised on end', async () => {
    const { pi, cwd } = rig({ idleMs: 10_000 })
    const file = '/tmp/sa/s.jsonl'
    const seen: any[] = []
    await pi.send(file, cwd, 'subagent')
    pi.subscribe(file, (e) => e.type === 'live' && seen.push(e.live.tools[0]))
    await until(() => pi.live(file).status === 'idle')
    const mid = seen.find((t) => t?.partial === 'working')
    expect(mid?.agents?.[0]).toMatchObject({
      agent: 'scout',
      status: 'running',
      items: [
        { type: 'text', text: 'hmm' },
        { type: 'tool', name: 'bash', args: { command: 'ls' } },
      ],
    })
    await pi.closeAll()
  })

  it('subagent: end clears partial', async () => {
    const { pi, cwd } = rig({ idleMs: 10_000 })
    const file = '/tmp/sb/s.jsonl'
    await pi.send(file, cwd, 'subagent slow hold')
    await until(() => pi.live(file).tools[0]?.partial === 'working')
    expect(pi.live(file).tools[0]!.agents![0]!.status).toBe('running')
    await until(() => pi.live(file).tools[0]?.result === 'done')
    const t = pi.live(file).tools[0]!
    expect(t.partial).toBeUndefined()
    expect(t.agents![0]!.status).toBe('completed')
    await pi.abort(file)
    await pi.closeAll()
  })

  it('hold: no idle close until released (idempotent)', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/hd/s.jsonl'
    await pi.send(file, cwd, 'hi')
    const a = pi.hold(file)
    const b = pi.hold(file)
    await until(() => pi.live(file).status === 'idle')
    await sleep(400) // > idleMs
    expect(pi.has(file)).toBe(true)
    a()
    a()
    await sleep(400)
    expect(pi.has(file)).toBe(true) // b still holds
    b()
    await until(() => !pi.has(file))
  })

  it('a turn not started by prompt() is not idle-closed', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/late/s.jsonl'
    await pi.send(file, cwd, 'lateturn')
    await until(() => pi.live(file).status === 'idle')
    await until(() => pi.live(file).status === 'running')
    await sleep(300) // > idleMs while the turn runs
    expect(pi.has(file)).toBe(true)
    await until(() => !pi.has(file))
  })

  it('model: set_model then set_thinking_level, never a settings write', async () => {
    const { pi, cwd, log } = rig()
    const r = await pi.start({
      cwd,
      text: 'x',
      model: { provider: 'claude-code', modelId: 'claude-opus-5-5', thinkingLevel: 'high' },
    })
    await pi.closeAll()
    const types = log()
      .filter((l) => l.kind === 'cmd')
      .map((l) => l.type)
    expect(types.slice(0, 3)).toEqual(['get_state', 'set_model', 'set_thinking_level'])
    expect(types.some((t) => /setting|persist/.test(t))).toBe(false)
    expect(r.sessionFile).toBeTruthy()
  })

  it('resume uses --session in argv', async () => {
    const { pi, cwd, log } = rig()
    await pi.send('/tmp/x/session.jsonl', cwd, 'hello')
    await pi.closeAll()
    expect(log().find((l) => l.kind === 'start').argv).toEqual(['--mode', 'rpc', '--session', '/tmp/x/session.jsonl'])
  })

  it('dialog round trip, blocks idle close', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/d/s.jsonl'
    await pi.send(file, cwd, 'dialog')
    await until(() => pi.live(file).dialogs.length > 0)
    expect(pi.live(file).dialogs[0]).toMatchObject({ requestId: 'ui1', method: 'select', options: ['Allow', 'Block'] })
    await sleep(400) // > idleMs: still alive while blocked
    expect(pi.has(file)).toBe(true)
    await pi.answerDialog(file, { requestId: 'ui1', value: 'Allow' })
    expect(pi.live(file).dialogs).toEqual([])
    await until(() => pi.live(file).status === 'idle')
    await until(() => !pi.has(file))
  })

  it('queues dialogs in order; answering ui2 first leaves ui1; no idle close while pending', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/d2/s.jsonl'
    await pi.send(file, cwd, 'dialog2')
    await until(() => pi.live(file).dialogs.length === 2)
    expect(pi.live(file).dialogs.map((d) => d.requestId)).toEqual(['ui1', 'ui2'])
    await pi.answerDialog(file, { requestId: 'ui2', confirmed: true })
    expect(pi.live(file).dialogs.map((d) => d.requestId)).toEqual(['ui1'])
    await sleep(400)
    expect(pi.has(file)).toBe(true)
    await expect(pi.answerDialog(file, { requestId: 'ui2', confirmed: true })).rejects.toThrow('No such dialog')
    await pi.answerDialog(file, { requestId: 'ui1', value: 'A' })
    await until(() => pi.live(file).status === 'idle')
    await pi.closeAll()
  })

  it('abort cancels pending dialogs without killing pi', async () => {
    const { pi, cwd, log } = rig()
    const file = '/tmp/d3/s.jsonl'
    await pi.send(file, cwd, 'dialognosignal')
    await until(() => pi.live(file).dialogs.length === 1)
    expect((await pi.abort(file)).killed).toBeUndefined()
    // abort() only writes the response to stdin; the fake logs it after replying to abort
    await until(() => log().some((l) => l.type === 'extension_ui_response'))
    expect(log().find((l) => l.type === 'extension_ui_response')).toMatchObject({ id: 'ui1', cancelled: true })
    expect(pi.live(file).dialogs).toEqual([])
    await until(() => pi.live(file).status === 'idle')
    expect(pi.has(file)).toBe(true)
    await pi.closeAll()
  })

  it('settling the run drops its dialogs', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/d4/s.jsonl'
    await pi.send(file, cwd, 'dialogrun')
    await until(() => pi.live(file).status === 'idle')
    expect(pi.live(file).dialogs).toEqual([])
    await pi.closeAll()
  })

  it('a dialog with a timeout removes itself', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/d5/s.jsonl'
    await pi.send(file, cwd, 'dialogtimeout')
    await until(() => pi.live(file).dialogs.length === 1)
    await until(() => pi.live(file).dialogs.length === 0)
    await pi.closeAll()
  })

  it('send while running → steer; abort → clear_queue before abort, texts returned', async () => {
    const { pi, cwd, log } = rig()
    const file = '/tmp/h/s.jsonl'
    expect((await pi.send(file, cwd, 'hold')).disposition).toBe('started')
    await until(() => pi.live(file).status === 'running')
    expect((await pi.send(file, cwd, 'more')).disposition).toBe('queued')
    expect(log().find((l) => l.type === 'prompt' && l.message === 'more').streamingBehavior).toBe('steer')
    expect(pi.queued(file).steering).toEqual(['more'])
    const { cleared } = await pi.abort(file)
    expect(cleared).toEqual(['more'])
    const types = log()
      .filter((l) => l.kind === 'cmd')
      .map((l) => l.type)
    expect(types.indexOf('clear_queue')).toBeLessThan(types.indexOf('abort'))
    await pi.closeAll()
  })

  describe('dequeue', () => {
    const held = async () => {
      const r = rig()
      const file = '/tmp/dq/s.jsonl'
      await r.pi.send(file, r.cwd, 'hold')
      await until(() => r.pi.live(file).status === 'running')
      await r.pi.send(file, r.cwd, 'a')
      await r.pi.send(file, r.cwd, 'b', 'followUp')
      await r.pi.send(file, r.cwd, 'c')
      await until(() => r.pi.queued(file).steering.length === 2 && r.pi.queued(file).followUp.length === 1)
      return { ...r, file }
    }
    const types = (log: () => any[]) =>
      log()
        .filter((l) => l.kind === 'cmd')
        .map((l) => l.type)

    it('all: returns steering then followUp, no abort, still running', async () => {
      const { pi, file, log } = await held()
      expect(await pi.dequeue(file)).toEqual({ cleared: ['a', 'c', 'b'] })
      expect(types(log)).not.toContain('abort')
      expect(pi.live(file).status).toBe('running')
      await until(() => pi.queued(file).steering.length === 0 && pi.queued(file).followUp.length === 0)
      await pi.abort(file)
      await pi.closeAll()
    })
    it('one: removes it and re-queues the rest in order with their behavior', async () => {
      const { pi, file, log } = await held()
      expect(await pi.dequeue(file, { index: 1, text: 'c' })).toEqual({ cleared: ['c'] })
      const after = log()
        .filter((l) => l.kind === 'cmd')
        .slice(log().findIndex((l) => l.type === 'clear_queue'))
      expect(after.filter((l) => l.type === 'prompt').map((l) => [l.message, l.streamingBehavior])).toEqual([
        ['a', 'steer'],
        ['b', 'followUp'],
      ])
      await until(() => pi.queued(file).followUp.length === 1)
      expect(pi.queued(file)).toEqual({ steering: ['a'], followUp: ['b'] })
      await pi.abort(file)
      await pi.closeAll()
    })
    it('mismatch removes nothing; shifted index still finds the text', async () => {
      const { pi, file } = await held()
      expect(await pi.dequeue(file, { index: 0, text: 'zzz' })).toEqual({ cleared: [] })
      await until(() => pi.queued(file).followUp.length === 1 && pi.queued(file).steering.length === 2)
      expect(pi.queued(file)).toEqual({ steering: ['a', 'c'], followUp: ['b'] })
      expect(await pi.dequeue(file, { index: 0, text: 'b' })).toEqual({ cleared: ['b'] })
      await pi.abort(file)
      await pi.closeAll()
    })
    it('a send in parallel is not lost', async () => {
      const { pi, cwd, file } = await held()
      const [r] = await Promise.all([pi.dequeue(file, { index: 0, text: 'a' }), pi.send(file, cwd, 'd')])
      expect(r).toEqual({ cleared: ['a'] })
      await until(() => pi.queued(file).steering.length === 2 && pi.queued(file).followUp.length === 1)
      expect(pi.queued(file).steering).toEqual(['c', 'd'])
      expect(pi.queued(file).followUp).toEqual(['b'])
      await pi.abort(file)
      await pi.closeAll()
    })
    it('a re-queue that fails sends the remaining texts back too', async () => {
      const r = rig()
      const file = '/tmp/dq/f.jsonl'
      await r.pi.send(file, r.cwd, 'hold')
      await until(() => r.pi.live(file).status === 'running')
      for (const t of ['a', 'flaky', 'c']) await r.pi.send(file, r.cwd, t)
      await until(() => r.pi.queued(file).steering.length === 3)
      expect(await r.pi.dequeue(file, { index: 0, text: 'a' })).toEqual({ cleared: ['a', 'flaky', 'c'] })
      await r.pi.abort(file)
      await r.pi.closeAll()
    })
    it('abort during a single dequeue gets all remaining texts and nothing is sent after it', async () => {
      const { pi, file, log } = await held()
      const [, a] = await Promise.all([pi.dequeue(file, { index: 0, text: 'a' }), pi.abort(file)])
      expect(a).toEqual({ cleared: ['c', 'b'] })
      const cmds = log()
        .filter((l) => l.kind === 'cmd')
        .map((l) => l.type)
      expect(cmds.slice(cmds.lastIndexOf('abort'))).toEqual(['abort'])
      await pi.closeAll()
    })
    it('unknown file → nothing', async () => {
      const { pi } = rig()
      expect(await pi.dequeue('/tmp/nope.jsonl')).toEqual({ cleared: [] })
    })
  })

  it('wedged pi: abort times out → killed, process gone, chat idle', async () => {
    const { pi, cwd } = rig({ abortMs: 200 })
    const file = '/tmp/w/s.jsonl'
    await pi.send(file, cwd, 'wedge')
    await until(() => pi.live(file).status === 'running')
    const r = await pi.abort(file)
    expect(r.killed).toBe(true)
    expect(pi.has(file)).toBe(false)
    expect(pi.live(file).status).toBe('idle')
  })

  it('cwd deleted under a running pi: abort kills at once', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/w/gone.jsonl'
    await pi.send(file, cwd, 'wedge')
    await until(() => pi.live(file).status === 'running')
    rmSync(cwd, { recursive: true })
    const t = Date.now()
    expect((await pi.abort(file)).killed).toBe(true)
    expect(Date.now() - t).toBeLessThan(5000)
    expect(pi.has(file)).toBe(false)
    expect(pi.live(file).status).toBe('idle')
  })

  it('sweep kills a pi whose cwd was deleted, leaves the others', async () => {
    const { pi, cwd, dir } = rig({ sweepMs: 50 })
    const other = join(dir, 'other')
    mkdirSync(other)
    await pi.send('/tmp/w/a.jsonl', cwd, 'wedge')
    await pi.send('/tmp/w/b.jsonl', other, 'hold')
    await until(() => pi.live('/tmp/w/a.jsonl').status === 'running')
    rmSync(cwd, { recursive: true })
    await until(() => !pi.has('/tmp/w/a.jsonl'), 8000)
    expect(pi.live('/tmp/w/a.jsonl').status).toBe('idle')
    expect(pi.has('/tmp/w/b.jsonl')).toBe(true)
    await pi.closeAll()
  })

  it('a second quick send is steered while the first prompt is still awaiting its response', async () => {
    const { pi, cwd, log } = rig()
    const file = '/tmp/q/s.jsonl'
    await pi.send(file, cwd, 'hold') // spawn first
    await sleep(150) // fake pi arms its hold 60 ms after the prompt
    await pi.abort(file)
    await until(() => pi.live(file).status === 'idle')
    const [a, b] = await Promise.all([pi.send(file, cwd, 'hold'), pi.send(file, cwd, 'again')])
    expect([a.disposition, b.disposition]).toEqual(['started', 'queued'])
    expect(
      log()
        .filter((l) => l.type === 'prompt')
        .at(-1).streamingBehavior,
    ).toBe('steer')
    await pi.closeAll()
  })

  it('autoTitle never spawns', async () => {
    const { pi, cwd, dir } = rig()
    expect(await pi.autoTitle({ file: '/tmp/n/s.jsonl', cwd, user: 'a' })).toBeUndefined()
    expect(existsSync(join(dir, 'log.jsonl'))).toBe(false) // fake pi logs on start
  })

  it('autoTitle: title + icon, names the session', async () => {
    const { pi, cwd } = rig({ idleMs: 10_000 })
    const file = '/tmp/t1/s.jsonl'
    await pi.send(file, cwd, 'hi')
    expect(await pi.autoTitle({ file, cwd, user: 'a' })).toEqual({ title: 'Fake Title', icon: 'rocket' })
    expect((await pi.state(file, cwd)).sessionName).toBe('Fake Title')
    await pi.closeAll()
  })

  it('autoTitle: named meanwhile → icon only, name untouched', async () => {
    const { pi, cwd } = rig({ env: { ...process.env, FAKE_PI_PRINT_DELAY: '1000' } })
    const file = '/tmp/t2/s.jsonl'
    await pi.send(file, cwd, 'hold') // a running turn keeps the process from idle-closing
    const p = pi.autoTitle({ file, cwd, user: 'a' })
    await sleep(100)
    await pi.setName(file, cwd, 'mine')
    expect(await p).toEqual({ icon: 'rocket' })
    expect((await pi.state(file, cwd)).sessionName).toBe('mine')
    await pi.closeAll()
  })

  it('crash → error status', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/c/s.jsonl'
    await pi.send(file, cwd, 'crash')
    await until(() => pi.live(file).status === 'error')
    expect(pi.live(file).error).toMatch(/exited unexpectedly/)
    expect(pi.has(file)).toBe(false)
  })

  it('idle exit → idle, no error', async () => {
    const { pi, cwd } = rig({ idleMs: 10_000 })
    const file = '/tmp/c/idle.jsonl'
    await pi.send(file, cwd, 'exitidle')
    await until(() => !pi.has(file))
    expect(pi.live(file).status).toBe('idle')
    expect(pi.live(file).error).toBeUndefined()
  })

  it('stripAnsi removes CSI and OSC', () => {
    expect(stripAnsi('\x1b[38;5;8mx\x1b[39m')).toBe('x')
    expect(stripAnsi('\x1b]8;;http://a\x07link\x1b]8;;\x1b\\!')).toBe('link!')
  })

  it('statuses and widgets: set (ANSI stripped), then cleared', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/ui/s.jsonl'
    await pi.send(file, cwd, 'uistatus hold')
    await until(() => !!pi.live(file).statuses.usage && !!pi.live(file).widgets.w)
    expect(pi.live(file).statuses).toEqual({ usage: 'hi there' })
    expect(pi.live(file).widgets).toEqual({ w: { lines: ['a', 'b'], placement: 'belowEditor' } })
    await pi.abort(file) // fake clears both on abort
    await until(() => !Object.keys(pi.live(file).statuses).length && !Object.keys(pi.live(file).widgets).length)
    expect(pi.live(file).widgets).toEqual({})
    await pi.closeAll()
  })

  it('crash resets statuses and widgets', async () => {
    const { pi, cwd } = rig()
    const file = '/tmp/ui2/s.jsonl'
    await pi.send(file, cwd, 'uistatus crash')
    await until(() => !!pi.live(file).statuses.usage && !!pi.live(file).widgets.w)
    await pi.abort(file) // fake exits on abort
    await until(() => pi.live(file).status === 'error')
    expect(pi.live(file).statuses).toEqual({})
    expect(pi.live(file).widgets).toEqual({})
  })

  it('models: cached, thinking levels derived', async () => {
    const { pi, log } = rig()
    const m = await pi.models()
    await pi.models()
    expect(log().filter((l) => l.kind === 'start')).toHaveLength(1)
    expect(log().find((l) => l.kind === 'start').argv).toEqual(['--mode', 'rpc', '--no-session'])
    expect(m.find((x) => x.modelId === 'claude-opus-5-5')?.thinkingLevels).toEqual([
      'off',
      'low',
      'medium',
      'high',
      'xhigh',
    ])
    expect(m.find((x) => x.modelId === 'claude-haiku-4-5')?.thinkingLevels).toEqual(['off'])
  })

  it('missing folder and trust_required are refused before spawning', async () => {
    const { pi, log, cwd } = rig({
      trust: { check: async (c: string) => ({ required: true, cwd: c }) },
    })
    await expect(pi.send('/x.jsonl', '/nonexistent/zzz', 'a')).rejects.toThrow(/folder missing/)
    await expect(pi.send('/x.jsonl', cwd, 'a')).rejects.toMatchObject({ _tag: 'TrustRequired' })
    expect(() => log()).toThrow() // no child was ever started
  })

  it('fork: pi --fork in the target cwd, new session file, process closed', async () => {
    const { pi, dir, log } = rig()
    const target = join(dir, 'wt')
    mkdirSync(target)
    const src = join(dir, 'src.jsonl')
    writeFileSync(src, '{"type":"session","id":"old","cwd":"/old"}\n{"type":"message","id":"m1"}\n')
    const r = await pi.fork({ cwd: target, source: src })
    const start = log().find((l) => l.kind === 'start')
    expect(start.argv).toEqual(['--mode', 'rpc', '--fork', src])
    expect(start.cwd).toBe(target)
    expect(r.sessionFile).not.toBe(src)
    expect(r.sessionId).not.toBe('old')
    const [h, m] = readFileSync(r.sessionFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    expect(h).toMatchObject({ id: r.sessionId, cwd: target, parentSession: src })
    expect(m).toEqual({ type: 'message', id: 'm1' })
    expect(pi.has(r.sessionFile)).toBe(false)
    await until(() => !!log().find((l) => l.kind === 'cmd' && l.type === 'get_state'))
  })

  it('fork: trust_required spawns nothing', async () => {
    const { pi, cwd, log } = rig({
      trust: { check: async (c: string) => ({ required: true, cwd: c }) },
    })
    await expect(pi.fork({ cwd, source: '/x.jsonl' })).rejects.toMatchObject({ _tag: 'TrustRequired' })
    expect(() => log()).toThrow()
  })
})

describe('Pi.suggestTitle', () => {
  it('returns title + icon from a one-shot run and sends no session command', async () => {
    const { pi, log } = rig()
    expect(await pi.suggestTitle({ user: 'hello' })).toEqual({ title: 'Fake Title', icon: 'rocket' })
    expect(log().filter((l) => l.kind === 'cmd' && !['get_state', 'get_available_models'].includes(l.type))).toEqual([])
    await pi.closeAll()
  })
})

describe('title model', () => {
  const OPUS = { provider: 'claude-code', modelId: 'claude-opus-5-5' }
  const HAIKU = 'claude-code/claude-haiku-4-5'
  const titleRuns = (r: ReturnType<typeof rig>) =>
    r
      .log()
      .filter((l) => l.kind === 'start' && l.argv.includes('-p'))
      .map((l) => l.argv as string[])
  const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1]

  it('uses the selected model and keeps --thinking off', async () => {
    const r = rig({ titleModel: () => OPUS })
    await r.pi.suggestTitle({ user: 'hello' })
    const [argv] = titleRuns(r)
    expect(flag(argv!, '--model')).toBe('claude-code/claude-opus-5-5')
    expect(flag(argv!, '--thinking')).toBe('off')
  })

  it.each([
    ['an unavailable model', { provider: 'claude-code', modelId: 'gone' }],
    ['the same id from another provider', { provider: 'anthropic', modelId: 'claude-opus-5-5' }],
    ['no selection', null],
  ])('falls back to Automatic for %s', async (_name, selected) => {
    const r = rig({ titleModel: () => selected })
    await r.pi.suggestTitle({ user: 'hello' })
    expect(flag(titleRuns(r)[0]!, '--model')).toBe(HAIKU)
  })

  it('reads the selection for every title', async () => {
    let selected: typeof OPUS | null = null
    const r = rig({ titleModel: () => selected })
    await r.pi.suggestTitle({ user: 'one' })
    selected = OPUS
    await r.pi.suggestTitle({ user: 'two' })
    expect(titleRuns(r).map((a) => flag(a, '--model'))).toEqual([HAIKU, 'claude-code/claude-opus-5-5'])
  })
})

describe('RpcClient ids', () => {
  it('are unique across clients', async () => {
    const { cwd } = rig()
    const ids: string[] = []
    for (let i = 0; i < 2; i++) {
      const c = new RpcClient(spawn(FAKE, [], { cwd, stdio: 'pipe' }))
      const orig = c.send.bind(c)
      c.send = (r) => {
        ids.push(String(r.id))
        return orig(r)
      }
      await c.request({ type: 'fast' })
      await c.close()
    }
    expect(ids[0]).not.toBe(ids[1])
  })
})

describe('pi host', () => {
  const hostDir = realpathSync(mkdtempSync(join('/tmp', 'ph-')))
  const hostOpts = {
    socket: join(hostDir, 'h.sock'),
    script: join(__dirname, '../pi-host/host.mjs'),
    piBin: FAKE,
    log: join(hostDir, 'h.log'),
  }
  afterAll(() => {
    spawnSync('pkill', ['-f', hostOpts.socket])
  })

  it('survives a client reload: reattach, abort, idle close, no duplicate spawn', async () => {
    const a = rig({ host: hostOpts })
    expect(await a.pi.ready).toBe(true)
    const file = '/tmp/hh/s.jsonl'
    await a.pi.send(file, a.cwd, 'hold')
    await until(() => a.pi.live(file).text !== '') // pi is really streaming (fake pi starts 60 ms after the prompt)
    a.pi.detachAll()
    expect(a.pi.has(file)).toBe(false)

    const b = rig({ host: hostOpts })
    // a send racing the boot must reuse the adopted child, not spawn a second one
    const early = b.pi.send(file, b.cwd, 'more')
    expect(await b.pi.ready).toBe(true)
    expect((await early).disposition).toBe('queued')
    expect(b.pi.has(file)).toBe(true)
    expect(b.pi.live(file).status).toBe('running')
    expect(a.log().filter((l) => l.kind === 'start')).toHaveLength(1) // only a's spawn: b adopted it

    await b.pi.abort(file)
    await until(() => b.pi.live(file).status === 'idle')
    await until(() => !b.pi.has(file)) // idle close (150 ms)
    expect((await (await ensureHost(hostOpts)).hello()).proto).toBe(1)
    await sleep(300)
    expect((await (await ensureHost(hostOpts)).hello()).children).toEqual([])
  })

  it('re-attached host child with a deleted cwd is swept', async () => {
    const a = rig({ host: hostOpts })
    expect(await a.pi.ready).toBe(true)
    const file = '/tmp/hh/dead.jsonl'
    await a.pi.send(file, a.cwd, 'wedge')
    await until(() => a.pi.live(file).status === 'running')
    a.pi.detachAll()
    rmSync(a.cwd, { recursive: true })
    const b = rig({ host: hostOpts })
    expect(await b.pi.ready).toBe(true)
    await until(() => !b.pi.has(file), 8000)
    await sleep(100)
    expect((await (await ensureHost(hostOpts)).hello()).children.filter((c: any) => c.meta?.key === file)).toEqual([])
  })

  it('restarts a host that exited, transparently', async () => {
    const r = rig({ host: hostOpts })
    expect(await r.pi.ready).toBe(true)
    await (await ensureHost(hostOpts)).retire() // no children: the host exits
    await until(() => !existsSync(hostOpts.socket), 5000).catch(() => {}) // socket may stay stale (ECONNREFUSED)
    await sleep(200)
    const file = '/tmp/hh/restart.jsonl'
    await r.pi.send(file, r.cwd, 'hi')
    expect(r.pi.has(file)).toBe(true)
    expect(r.pi.hostActive()).toBe(true)
    expect((await (await ensureHost(hostOpts)).hello()).children).toHaveLength(1) // it lives in the new host
  })

  it('adopts the running chats of an outdated host before retiring it', async () => {
    const dir = realpathSync(mkdtempSync(join('/tmp', 'ph-')))
    const src = readFileSync(join(__dirname, '../pi-host/host.mjs'), 'utf8')
    writeFileSync(join(dir, 'old.mjs'), src)
    writeFileSync(join(dir, 'new.mjs'), `${src}\n// changed\n`)
    const oldH = {
      socket: join(dir, 'pi-host-aaaa.sock'),
      piBin: FAKE,
      log: join(dir, 'old.log'),
      script: join(dir, 'old.mjs'),
    }
    const newH = {
      socket: join(dir, 'pi-host-bbbb.sock'),
      piBin: FAKE,
      log: join(dir, 'new.log'),
      script: join(dir, 'new.mjs'),
    }
    try {
      const a = rig({ host: oldH })
      expect(await a.pi.ready).toBe(true)
      const file = '/tmp/hh/stale.jsonl'
      await a.pi.send(file, a.cwd, 'hold')
      await until(() => a.pi.live(file).text !== '')
      a.pi.detachAll()

      const b = rig({ host: newH })
      expect(await b.pi.ready).toBe(true)
      expect(b.pi.hostActive()).toBe(true)
      expect(b.pi.has(file)).toBe(true)
      expect(b.pi.live(file).status).toBe('running')
      const second = '/tmp/hh/second.jsonl'
      await b.pi.send(second, b.cwd, 'hi')
      expect((await hostClient(newH.socket).hello()).children.some((c: any) => c.meta?.key === second)).toBe(true)
      b.pi.detachAll() // simulated rebuild: nothing is killed

      const c = rig({ host: newH })
      expect(await c.pi.ready).toBe(true)
      expect(c.pi.has(file)).toBe(true)
      expect(c.pi.live(file).status).toBe('running')
      await c.pi.abort(file)
      await until(() => !c.pi.has(file)) // idle close; the retired old host then exits
      await until(() => readFileSync(oldH.log, 'utf8').includes(' exit\n'), 5000)
      await until(() => !existsSync(oldH.socket), 5000)
    } finally {
      spawnSync('pkill', ['-f', dir])
    }
  })

  const twoHosts = () => {
    const dir = realpathSync(mkdtempSync(join('/tmp', 'ph-')))
    const src = readFileSync(join(__dirname, '../pi-host/host.mjs'), 'utf8')
    writeFileSync(join(dir, 'old.mjs'), src)
    writeFileSync(join(dir, 'new.mjs'), `${src}\n// changed\n`)
    const mk = (n: string, id: string) => ({
      socket: join(dir, `pi-host-${id}.sock`),
      piBin: FAKE,
      log: join(dir, `${n}.log`),
      script: join(dir, `${n}.mjs`),
    })
    return { dir, oldH: mk('old', 'aaaa'), newH: mk('new', 'bbbb') }
  }
  const idleChild = async (h: typeof hostOpts, cwd: string, key: string) =>
    (await (await ensureHost(h)).spawn({ args: ['--mode', 'rpc'], cwd, env: process.env, meta: { key, cwd } })).detach()

  it('duplicate key across hosts: keeps the running child and closes the idle one', async () => {
    for (const runningOld of [false, true]) {
      const { dir, oldH, newH } = twoHosts()
      try {
        const [runH, idleH] = runningOld ? [oldH, newH] : [newH, oldH]
        const file = '/tmp/hh/dup.jsonl'
        const a = rig({ host: runH })
        expect(await a.pi.ready).toBe(true)
        await a.pi.send(file, a.cwd, 'hold')
        await until(() => a.pi.live(file).text !== '')
        a.pi.detachAll()
        await idleChild(idleH, a.cwd, file)

        const b = rig({ host: newH })
        expect(await b.pi.ready).toBe(true)
        expect(b.pi.has(file)).toBe(true)
        expect(b.pi.live(file).status).toBe('running')
        await until(
          async () =>
            (
              await hostClient(idleH.socket)
                .hello()
                .catch(() => ({ children: [] }))
            ).children.length === 0,
        )
        expect((await hostClient(runH.socket).hello()).children).toHaveLength(1)
        b.pi.detachAll()
      } finally {
        spawnSync('pkill', ['-f', dir])
      }
    }
  })

  it('keeps the pooled child when both duplicates run and leaves the other alone', async () => {
    const { dir, oldH, newH } = twoHosts()
    try {
      const file = '/tmp/hh/both.jsonl'
      const start = async (h: typeof oldH) => {
        const a = rig({ host: h })
        expect(await a.pi.ready).toBe(true)
        await a.pi.send(file, a.cwd, 'hold')
        await until(() => a.pi.live(file).text !== '')
        a.pi.detachAll()
      }
      await start(newH)
      // hold the new host's child as another live process so the old-host piano doesn't adopt it
      const id = (await hostClient(newH.socket).hello()).children[0]!.id
      const raw = connect(newH.socket)
      await new Promise((r) => raw.once('connect', r))
      raw.write(`${JSON.stringify({ type: '__host', op: 'attach', id, owner: process.ppid })}\n`)
      await until(async () => (await hostClient(newH.socket).hello()).children[0]?.owner === process.ppid)
      await start(oldH)
      raw.destroy()
      await until(async () => (await hostClient(newH.socket).hello()).children[0]?.owner === undefined)
      const b = rig({ host: newH })
      expect(await b.pi.ready).toBe(true)
      expect(b.pi.live(file).status).toBe('running')
      expect((await hostClient(oldH.socket).hello()).children).toHaveLength(1) // not closed
      expect((await hostClient(newH.socket).hello()).children).toHaveLength(1)
      b.pi.detachAll()
    } finally {
      spawnSync('pkill', ['-f', dir])
    }
  })

  it('does not adopt a current-host child attached by another live piano', async () => {
    const a = rig({ host: hostOpts })
    expect(await a.pi.ready).toBe(true)
    const file = '/tmp/hh/cur-foreign.jsonl'
    await a.pi.send(file, a.cwd, 'hold')
    await until(() => a.pi.live(file).text !== '')
    a.pi.detachAll()
    const id = (await hostClient(hostOpts.socket).hello()).children.find((c: any) => c.meta?.key === file)!.id
    const raw = connect(hostOpts.socket)
    await new Promise((r) => raw.once('connect', r))
    raw.write(`${JSON.stringify({ type: '__host', op: 'attach', id, owner: process.ppid })}\n`)
    await until(
      async () =>
        (await hostClient(hostOpts.socket).hello()).children.find((c: any) => c.id === id)?.owner === process.ppid,
    )
    const b = rig({ host: hostOpts })
    expect(await b.pi.ready).toBe(true)
    expect(b.pi.has(file)).toBe(false)
    raw.destroy()
    await until(
      async () =>
        (await hostClient(hostOpts.socket).hello()).children.find((c: any) => c.id === id)?.owner === undefined,
    )
    const c = rig({ host: hostOpts })
    expect(await c.pi.ready).toBe(true)
    expect(c.pi.has(file)).toBe(true)
    await c.pi.abort(file)
  })

  it('leaves an old host alone while a live foreign piano holds a chat', async () => {
    const { dir, oldH, newH } = twoHosts()
    try {
      const a = rig({ host: oldH })
      expect(await a.pi.ready).toBe(true)
      const file = '/tmp/hh/foreign.jsonl'
      await a.pi.send(file, a.cwd, 'hold')
      await until(() => a.pi.live(file).text !== '')
      a.pi.detachAll()
      const id = (await hostClient(oldH.socket).hello()).children[0]!.id
      // a raw client attached as another live process (the test runner's parent)
      const raw = connect(oldH.socket)
      await new Promise((r) => raw.once('connect', r))
      raw.write(`${JSON.stringify({ type: '__host', op: 'attach', id, owner: process.ppid })}\n`)
      await until(async () => (await hostClient(oldH.socket).hello()).children[0]?.owner === process.ppid)

      const b = rig({ host: newH })
      expect(await b.pi.ready).toBe(true)
      expect(b.pi.has(file)).toBe(false)
      const hello = await hostClient(oldH.socket).hello() // not retired, still owned
      expect(hello.children).toHaveLength(1)
      expect(hello.children[0]!.owner).toBe(process.ppid)
      raw.destroy()
      await until(async () => (await hostClient(oldH.socket).hello()).children[0]?.owner === undefined)
      const c = rig({ host: newH }) // owner gone: adopted as before
      expect(await c.pi.ready).toBe(true)
      expect(c.pi.has(file)).toBe(true)
      c.pi.detachAll()
    } finally {
      spawnSync('pkill', ['-f', dir])
    }
  })

  it('restarts the host on the socket of the current script', async () => {
    const { dir, oldH, newH } = twoHosts()
    try {
      let cur = oldH.socket
      const r = rig({ host: { ...oldH, socketFor: () => cur } })
      expect(await r.pi.ready).toBe(true)
      await (await ensureHost(oldH)).retire()
      await sleep(300)
      cur = newH.socket // the script changed meanwhile
      await r.pi.send('/tmp/hh/sock.jsonl', r.cwd, 'hi')
      expect(r.pi.hostActive()).toBe(true)
      expect((await hostClient(newH.socket).hello()).children).toHaveLength(1)
    } finally {
      spawnSync('pkill', ['-f', dir])
    }
  })

  it('removes a stale pi-host socket file', async () => {
    const dir = realpathSync(mkdtempSync(join('/tmp', 'ph-')))
    const stale = join(dir, 'pi-host-cafe.sock')
    writeFileSync(stale, '')
    const opts = {
      socket: join(dir, 'pi-host-bbbb.sock'),
      piBin: FAKE,
      log: join(dir, 'h.log'),
      script: join(__dirname, '../pi-host/host.mjs'),
    }
    try {
      const r = rig({ host: opts })
      expect(await r.pi.ready).toBe(true)
      expect(existsSync(stale)).toBe(false)
    } finally {
      spawnSync('pkill', ['-f', dir])
    }
  })
})
