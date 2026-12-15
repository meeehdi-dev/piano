#!/usr/bin/env node
// Fake `pi --mode rpc` for tests. Logs argv, env and every received record to $FAKE_PI_LOG (JSONL).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'

const log = (o) => process.env.FAKE_PI_LOG && appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify(o) + '\n')
const argv = process.argv.slice(2)
log({ kind: 'start', argv, env: Object.keys(process.env), cwd: process.cwd() })

const dir = process.env.FAKE_PI_DIR || process.cwd()
mkdirSync(dir, { recursive: true })
const si = argv.indexOf('--session')
let sessionFile = si >= 0 ? argv[si + 1] : join(dir, `s-${process.pid}.jsonl`)
// FAKE_PI_UNIQUE_SID=1: a distinct session id per spawn (default: 'sid-1').
let sessionId = process.env.FAKE_PI_UNIQUE_SID ? `sid-${process.pid}` : 'sid-1'
// `--fork <src>`: copy src into $FAKE_PI_SESSIONS/<dir for cwd>/ with a new header (like pi's SessionManager.forkFrom).
const fi = argv.indexOf('--fork')
if (fi >= 0) {
  const src = argv[fi + 1]
  const [header, ...entries] = readFileSync(src, 'utf8').split('\n').filter(Boolean)
  sessionId = `fork-${randomUUID()}`
  const cwd = process.cwd()
  const d = join(
    process.env.FAKE_PI_SESSIONS || dir,
    `--${resolve(cwd)
      .replace(/^[/\\]/, '')
      .replace(/[/\\:]/g, '-')}--`,
  )
  mkdirSync(d, { recursive: true })
  sessionFile = join(d, `${new Date().toISOString().replace(/[:.]/g, '-')}_${sessionId}.jsonl`)
  const h = { ...JSON.parse(header), id: sessionId, timestamp: new Date().toISOString(), cwd, parentSession: src }
  writeFileSync(sessionFile, [JSON.stringify(h), ...entries].join('\n') + '\n')
}
// FAKE_PI_NO_MODEL_STARTS=<N>: the first N starts (counted in $FAKE_PI_DIR/starts) report pi's placeholder model.
let noModel = false
if (process.env.FAKE_PI_NO_MODEL_STARTS) {
  const f = join(dir, 'starts')
  let n = 0
  try {
    n = Number(readFileSync(f, 'utf8'))
  } catch {}
  writeFileSync(f, String(n + 1))
  noModel = n < Number(process.env.FAKE_PI_NO_MODEL_STARTS)
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const res = (c, data) =>
  out({ id: c.id, type: 'response', command: c.type, success: true, ...(data === undefined ? {} : { data }) })
let running = false
let steering = []
let followUp = []
const qu = () => out({ type: 'queue_update', steering, followUp })
let sessionName
const flaky = new Set()
const dialogs = new Map()

// One-shot title run (`pi -p ...`): print {title, icon} JSON and exit, optionally after a delay.
if (argv.includes('-p')) {
  setTimeout(
    () => {
      process.stdout.write('{"title":"Fake Title","icon":"rocket"}\n')
      process.exit(0)
    },
    Number(process.env.FAKE_PI_PRINT_DELAY || 0),
  )
} else if (process.env.FAKE_PI_CRASH_ON_START) {
  process.stderr.write('boom\n')
  process.exit(3)
}

const run = async (message) => {
  await new Promise((r) => setTimeout(r, 60)) // lets tests subscribe after the prompt response
  out({ type: 'agent_start' })
  out({ type: 'message_start', message: { role: 'assistant' } })
  out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'a\u2028b' } })
  if (message.includes('tool')) {
    out({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_end',
        contentIndex: 1,
        toolCall: { id: 't1', name: 'bash', arguments: { command: 'ls' } },
      },
    })
    out({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'ls' } })
    out({
      type: 'tool_execution_end',
      toolCallId: 't1',
      toolName: 'bash',
      result: { content: [{ type: 'text', text: 'ok' }] },
      isError: false,
    })
  }
  if (message.includes('subagent')) {
    const asst = (content) => ({ role: 'assistant', content })
    out({
      type: 'tool_execution_start',
      toolCallId: 's1',
      toolName: 'subagent',
      args: { agent: 'scout', task: 'look' },
    })
    out({
      type: 'tool_execution_update',
      toolCallId: 's1',
      toolName: 'subagent',
      args: {},
      partialResult: {
        content: [{ type: 'text', text: 'working' }],
        details: {
          mode: 'single',
          isError: false,
          results: [
            {
              agent: 'scout',
              agentSource: 'user',
              task: 'look',
              status: 'running',
              messages: [
                asst([
                  { type: 'text', text: 'hmm' },
                  { type: 'toolCall', name: 'bash', arguments: { command: 'ls' } },
                ]),
              ],
            },
          ],
        },
      },
    })
    if (message.includes('slow')) await new Promise((r) => setTimeout(r, 300))
    out({
      type: 'tool_execution_end',
      toolCallId: 's1',
      toolName: 'subagent',
      result: {
        content: [{ type: 'text', text: 'done' }],
        details: {
          mode: 'single',
          isError: false,
          results: [{ agent: 'scout', agentSource: 'user', task: 'look', status: 'completed', messages: [] }],
        },
      },
      isError: false,
    })
  }
  if (message.includes('bgjob')) {
    // like the subagent extension: a status while a background job runs, cleared 400 ms after the run settled
    out({
      type: 'extension_ui_request',
      id: 'b1',
      method: 'setStatus',
      statusKey: 'subagent',
      statusText: '1 subagent job',
    })
    setTimeout(() => {
      out({ type: 'extension_ui_request', id: 'b2', method: 'setStatus', statusKey: 'subagent' })
      if (message.includes('follow')) {
        // the extension's follow-up turn: no prompt(), starts shortly after the status cleared, runs past idleMs
        setTimeout(() => out({ type: 'agent_start' }), 50)
        setTimeout(() => out({ type: 'agent_settled' }), 600)
      }
    }, 400)
  }
  if (message.includes('uistatus')) {
    out({
      type: 'extension_ui_request',
      id: 'u1',
      method: 'setStatus',
      statusKey: 'usage',
      statusText: '\x1b[38;5;8mhi\x1b[39m\nthere',
    })
    out({
      type: 'extension_ui_request',
      id: 'u2',
      method: 'setWidget',
      widgetKey: 'w',
      widgetLines: ['\x1b[1ma\x1b[22m', 'b'],
      widgetPlacement: 'belowEditor',
    })
    await new Promise((r) => dialogs.set('abort', r)) // gated on abort, not wall-clock
    if (!message.includes('crash')) {
      out({ type: 'extension_ui_request', id: 'u3', method: 'setStatus', statusKey: 'usage' })
      out({ type: 'extension_ui_request', id: 'u4', method: 'setWidget', widgetKey: 'w' })
    }
  }
  if (message.includes('questionnaire:')) {
    // 'questionnaire:<json>' raises piano:questionnaire with that JSON and logs the answer
    out({
      type: 'extension_ui_request',
      id: 'qn1',
      method: 'input',
      title: 'piano:questionnaire',
      placeholder: message.slice(message.indexOf('questionnaire:') + 14),
    })
    await new Promise((r) =>
      dialogs.set('qn1', (c) => {
        log({ kind: 'got', id: 'qn1', response: c })
        r()
      }),
    )
  } else if (message.includes('newchat')) {
    // 'newchat:<json>' sends piano:new_chat with that JSON (default: General); always asks for targets first
    const raw = message.includes('newchat:')
      ? message.slice(message.indexOf('newchat:') + 8)
      : JSON.stringify({ target: 'agent:general', prompt: 'hello there' })
    out({ type: 'extension_ui_request', id: 'nt1', method: 'input', title: 'piano:targets', placeholder: '' })
    out({ type: 'extension_ui_request', id: 'nc1', method: 'input', title: 'piano:new_chat', placeholder: raw })
    await Promise.all(['nt1', 'nc1'].map((id) => new Promise((r) => dialogs.set(id, r))))
  } else if (message.includes('listchats')) {
    out({ type: 'extension_ui_request', id: 'lc1', method: 'input', title: 'piano:chats', placeholder: '' })
    await new Promise((r) =>
      dialogs.set('lc1', (c) => {
        log({ kind: 'got', id: 'lc1', response: c })
        r()
      }),
    )
  } else if (message.includes('sendchat:')) {
    // 'sendchat:<json>' raises piano:send_chat with that JSON and logs the answer
    // '<json> ||| <json2>' raises a second request (sc2) after the first is answered
    const rest = message.slice(message.indexOf('sendchat:') + 9)
    const [first, second] = (() => {
      try {
        JSON.parse(rest)
        return [rest]
      } catch {
        return rest.split(' ||| ')
      }
    })()
    for (const [id, ph] of [
      ['sc1', first],
      ['sc2', second],
    ]) {
      if (ph === undefined) continue
      out({ type: 'extension_ui_request', id, method: 'input', title: 'piano:send_chat', placeholder: ph })
      await new Promise((r) =>
        dialogs.set(id, (c) => {
          log({ kind: 'got', id, response: c })
          r()
        }),
      )
    }
  } else if (message.includes('dialog2')) {
    out({ type: 'extension_ui_request', id: 'ui1', method: 'select', title: 'One?', options: ['A', 'B'] })
    out({ type: 'extension_ui_request', id: 'ui2', method: 'confirm', title: 'Two?' })
    await Promise.all(['ui1', 'ui2'].map((id) => new Promise((r) => dialogs.set(id, r))))
  } else if (message.includes('dialognosignal')) {
    // like pi's editor(): no signal, so only a response (or abort) ends it
    out({ type: 'extension_ui_request', id: 'ui1', method: 'editor', title: 'Edit' })
    await new Promise((r) => {
      dialogs.set('ui1', () => {
        log({ kind: 'got', what: 'response' })
        r()
      })
      dialogs.set('abort', () => {
        log({ kind: 'got', what: 'abort' })
        r()
      })
    })
  } else if (message.includes('dialogrun')) {
    out({ type: 'extension_ui_request', id: 'ui1', method: 'select', title: 'Allow?', options: ['Allow', 'Block'] })
  } else if (message.includes('dialogtimeout')) {
    out({
      type: 'extension_ui_request',
      id: 'ui1',
      method: 'select',
      title: 'Allow?',
      options: ['Allow', 'Block'],
      timeout: 50,
    })
    await new Promise((r) => setTimeout(r, 400))
  } else if (message.includes('dialog')) {
    out({ type: 'extension_ui_request', id: 'ui1', method: 'select', title: 'Allow?', options: ['Allow', 'Block'] })
    await new Promise((r) => dialogs.set('ui1', r))
  }
  if (message.includes('wedge')) {
    await new Promise(() => {})
  }
  if (message.includes('hold')) await new Promise((r) => dialogs.set('hold', r))
  if (message.includes('crash')) process.exit(1)
  out({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } })
  out({ type: 'agent_end' })
  out({ type: 'agent_settled' })
  running = false
}

// wedge: a frozen pi (deleted cwd): never answers abort, ignores stdin EOF and SIGTERM.
let wedged = false
process.on('SIGTERM', () => {
  if (!wedged) process.exit(0)
})

const handle = (c) => {
  log({ kind: 'cmd', ...c })
  if (wedged && c.type === 'abort') return
  switch (c.type) {
    case 'get_state':
      return res(c, {
        model: noModel ? { provider: 'unknown', id: 'unknown' } : { provider: 'fake', id: 'fake-model' },
        sessionFile,
        sessionId,
        isStreaming: running,
        ...(sessionName ? { sessionName } : {}),
      })
    case 'prompt':
      if (running) {
        if (!c.streamingBehavior)
          return out({ id: c.id, type: 'response', command: 'prompt', success: false, error: 'Agent is streaming' })
        // knob: a 'flaky…' message is queued the first time and rejected on every later prompt
        if (c.message.startsWith('flaky') && flaky.has(c.message))
          return out({ id: c.id, type: 'response', command: 'prompt', success: false, error: 'rejected' })
        if (c.message.startsWith('flaky')) flaky.add(c.message)
        ;(c.streamingBehavior === 'followUp' ? followUp : steering).push(c.message)
        qu()
        return res(c, { disposition: 'queued' })
      }
      running = true
      if (c.message.includes('wedge')) wedged = true
      res(c, { disposition: 'started' })
      void run(c.message)
      return
    case 'clear_queue': {
      const r = { steering, followUp }
      steering = []
      followUp = []
      qu()
      return res(c, r)
    }
    case 'abort':
      dialogs.get('hold')?.()
      dialogs.get('abort')?.()
      return res(c)
    case 'set_model':
      return res(c, { provider: c.provider, id: c.modelId })
    case 'set_thinking_level':
      return res(c)
    case 'set_session_name':
      sessionName = c.name
      return res(c)
    case 'get_available_models':
      return res(c, {
        models: [
          { provider: 'claude-code', id: 'claude-haiku-4-5', name: 'Haiku', reasoning: false },
          {
            provider: 'claude-code',
            id: 'claude-opus-5-5',
            name: 'Opus',
            reasoning: true,
            thinkingLevelMap: { minimal: null, xhigh: 'xhigh' },
          },
        ],
      })
    case 'slow':
      setTimeout(() => res(c, 'slow'), 80)
      return
    case 'fast':
      return res(c, 'fast')
    case 'extension_ui_response':
      dialogs.get(c.id)?.(c)
      return
    default:
      return out({ id: c.id, type: 'response', command: c.type, success: false, error: `unknown ${c.type}` })
  }
}

// LF-only framing, like the real thing.
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) !== -1) {
    const l = buf.slice(0, i)
    buf = buf.slice(i + 1)
    if (l.trim()) handle(JSON.parse(l))
  }
})
process.stdin.on('end', () => {
  if (wedged) return
  if (!argv.includes('-p')) process.exit(0)
}) // -p stdin is /dev/null: stay for the delayed print
