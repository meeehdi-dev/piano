#!/usr/bin/env node
// Fake `claude -p --input-format stream-json` for get_usage. Logs each start and clean exit to $FAKE_CLAUDE_LOG (JSONL).
// $FAKE_CLAUDE_MODE: answer (default) | refuse | garbage | exit | hang | linger. $FAKE_CLAUDE_ANSWER: the get_usage payload.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const { FAKE_CLAUDE_LOG, FAKE_CLAUDE_MODE: mode = 'answer', FAKE_CLAUDE_ANSWER } = process.env
const log = (o) => appendFileSync(FAKE_CLAUDE_LOG, `${JSON.stringify(o)}\n`)
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const reply = (response) => out({ type: 'control_response', response })
log({ kind: 'start', pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), env: process.env })

if (mode === 'exit') {
  process.stderr.write('boom-stderr\n')
  process.exit(3)
}
if (mode === 'hang' || mode === 'linger') {
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
}

let initialized = false
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const { type, request_id, request } = JSON.parse(line)
  if (type !== 'control_request' || mode === 'hang') return
  if (request.subtype === 'initialize') {
    initialized = true
    out({ type: 'system', subtype: 'init' })
    reply({ request_id, subtype: 'success', response: { commands: [] } })
  } else if (request.subtype === 'get_usage' && request.skip_behaviors === true && initialized) {
    if (mode === 'garbage') process.stdout.write('{"type":"control_response", not json\n')
    // Later, so that a stdin closed too early ends the process without an answer (as the real CLI).
    setTimeout(() => {
      if (mode === 'garbage') process.exit(0)
      if (mode === 'refuse') reply({ request_id, subtype: 'error', error: 'refused' })
      else reply({ request_id, subtype: 'success', response: JSON.parse(FAKE_CLAUDE_ANSWER) })
    }, 50)
  }
})
rl.on('close', () => {
  if (mode === 'hang' || mode === 'linger') return
  log({ kind: 'end' })
  process.exit(0)
})
