#!/usr/bin/env node
// Fake `pi --mode rpc` for tests. Logs argv, env and every received record to $FAKE_PI_LOG (JSONL).
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const log = (o) => process.env.FAKE_PI_LOG && appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify(o) + '\n')
const argv = process.argv.slice(2)
log({ kind: 'start', argv, env: Object.keys(process.env), cwd: process.cwd() })

const dir = process.env.FAKE_PI_DIR || process.cwd()
mkdirSync(dir, { recursive: true })
const si = argv.indexOf('--session')
const sessionFile = si >= 0 ? argv[si + 1] : join(dir, `s-${process.pid}.jsonl`)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const res = (c, data) => out({ id: c.id, type: 'response', command: c.type, success: true, ...(data === undefined ? {} : { data }) })
let running = false
let queue = []
let sessionName
const dialogs = new Map()

if (process.env.FAKE_PI_CRASH_ON_START) { process.stderr.write('boom\n'); process.exit(3) }

const run = async (message) => {
  await new Promise((r) => setTimeout(r, 60)) // lets tests subscribe after the prompt response
  out({ type: 'agent_start' })
  out({ type: 'message_start', message: { role: 'assistant' } })
  out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'a\u2028b' } })
  if (message.includes('tool')) {
    out({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', contentIndex: 1, toolCall: { id: 't1', name: 'bash', arguments: { command: 'ls' } } } })
    out({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'ls' } })
    out({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'bash', result: { content: [{ type: 'text', text: 'ok' }] }, isError: false })
  }
  if (message.includes('dialog')) {
    out({ type: 'extension_ui_request', id: 'ui1', method: 'select', title: 'Allow?', options: ['Allow', 'Block'] })
    await new Promise((r) => dialogs.set('ui1', r))
  }
  if (message.includes('hold')) await new Promise((r) => dialogs.set('hold', r))
  if (message.includes('crash')) process.exit(1)
  out({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } })
  out({ type: 'agent_end' })
  out({ type: 'agent_settled' })
  running = false
}

const handle = (c) => {
  log({ kind: 'cmd', ...c })
  switch (c.type) {
    case 'get_state': return res(c, { sessionFile, sessionId: 'sid-1', isStreaming: running, ...(sessionName ? { sessionName } : {}) })
    case 'prompt':
      if (running) {
        if (!c.streamingBehavior) return out({ id: c.id, type: 'response', command: 'prompt', success: false, error: 'Agent is streaming' })
        queue.push(c.message)
        out({ type: 'queue_update', steering: queue, followUp: [] })
        return res(c, { disposition: 'queued' })
      }
      running = true
      res(c, { disposition: 'started' })
      void run(c.message)
      return
    case 'clear_queue': { const s = queue; queue = []; return res(c, { steering: s, followUp: [] }) }
    case 'abort': dialogs.get('hold')?.(); return res(c)
    case 'set_model': return res(c, { provider: c.provider, id: c.modelId })
    case 'set_thinking_level': return res(c)
    case 'set_session_name': sessionName = c.name; return res(c)
    case 'get_available_models':
      return res(c, { models: [
        { provider: 'claude-code', id: 'claude-haiku-4-5', name: 'Haiku', reasoning: false },
        { provider: 'claude-code', id: 'claude-opus-5-5', name: 'Opus', reasoning: true, thinkingLevelMap: { minimal: null, xhigh: 'xhigh' } },
      ] })
    case 'slow': setTimeout(() => res(c, 'slow'), 80); return
    case 'fast': return res(c, 'fast')
    case 'extension_ui_response': dialogs.get(c.id)?.(); return
    default: return out({ id: c.id, type: 'response', command: c.type, success: false, error: `unknown ${c.type}` })
  }
}

// LF-only framing, like the real thing.
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) !== -1) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) handle(JSON.parse(l)) }
})
process.stdin.on('end', () => process.exit(0))
