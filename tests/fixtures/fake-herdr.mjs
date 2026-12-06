#!/usr/bin/env node
// Fake herdr. Appends argv (JSON line) to $FAKE_HERDR_LOG.
// $FAKE_HERDR_SCRIPT = JSON file { "<first two args joined by space>": { out?, err?, code? } }.
// Shapes copied from herdr 0.9.5 (paths sanitized).
import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(process.env.FAKE_HERDR_LOG, JSON.stringify({ args, env: Object.keys(process.env).filter((k) => k.startsWith('HERDR_')) }) + '\n')
const script = JSON.parse(readFileSync(process.env.FAKE_HERDR_SCRIPT, 'utf8'))
const r = script[args.slice(0, 2).join(' ')]
if (!r) { process.stderr.write(JSON.stringify({ error: { code: 'unscripted', message: args.join(' ') } })); process.exit(1) }
if (r.out !== undefined) process.stdout.write(typeof r.out === 'string' ? r.out : JSON.stringify(r.out))
if (r.err !== undefined) process.stderr.write(typeof r.err === 'string' ? r.err : JSON.stringify(r.err))
process.exit(r.code ?? 0)
