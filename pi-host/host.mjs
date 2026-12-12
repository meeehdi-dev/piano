#!/usr/bin/env node
// Long-lived host owning pooled `pi --mode rpc` children so a running turn survives piano restarts.
// Protocol (JSONL, control lines have type "__host"): see PLAN.md / tests/pi-host.test.ts.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import net from 'node:net'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const H = '__host'

const stickyKey = (m) =>
  m?.type === 'extension_ui_request' &&
  (m.method === 'setStatus' ? `s:${m.statusKey}` : m.method === 'setWidget' ? `w:${m.widgetKey}` : null)
/** Latest setStatus / setWidget request per key (clears included, so they replay as deletes). */
const sticky = (buffer) => [
  ...new Map(
    buffer.flatMap((m) => {
      const k = stickyKey(m)
      return k ? [[k, m]] : []
    }),
  ).values(),
]

/** Replay buffer: what a late attacher needs to rebuild the live view of the current turn. */
export function compact(buffer, msg) {
  const t = msg?.type
  if (t === 'response') return buffer
  if (t === 'agent_start' || t === 'agent_settled') return [...sticky(buffer), msg]
  if (t === 'extension_ui_response')
    return buffer.filter((m) => !(m.type === 'extension_ui_request' && m.id === msg.id))
  if (t === 'queue_update') return [...buffer.filter((m) => m.type !== 'queue_update'), msg]
  if (t === 'message_start' && msg.message?.role === 'assistant') {
    const q = buffer.findLast((m) => m.type === 'queue_update')
    const keep = buffer.filter(
      (m) => m.type === 'agent_start' || m === q || (m.type === 'extension_ui_request' && !stickyKey(m)),
    )
    return [...sticky(buffer), ...keep, msg]
  }
  return [...buffer, msg]
}

const lines = (onLine) => {
  let buf = ''
  return (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) !== -1) {
      const l = buf.slice(0, i).replace(/\r$/, '')
      buf = buf.slice(i + 1)
      if (l.trim()) onLine(l)
    }
  }
}
const parse = (l) => {
  try {
    return JSON.parse(l)
  } catch {
    return null
  }
}

function main() {
  const a = process.argv.slice(2)
  const opt = (k, d) => {
    const i = a.indexOf(k)
    return i >= 0 ? a[i + 1] : d
  }
  const sock = opt('--socket'),
    piBin = opt('--pi-bin'),
    logFile = opt('--log')
  const orphanMs = Number(opt('--orphan-ms', 600000)),
    idleExitMs = Number(opt('--idle-exit-ms', 600000))
  const log = (s) => {
    try {
      appendFileSync(logFile, `${new Date().toISOString()} ${s}\n`)
    } catch {}
  }
  if (!sock || !piBin || !logFile) {
    console.error('usage: host.mjs --socket <path> --pi-bin <path> --log <path>')
    process.exit(2)
  }
  const version = createHash('sha1')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest('hex')

  const children = new Map()
  const clients = new Set()
  let retiring = false
  let idleSince = Date.now()
  let nextId = 1
  let server

  const quit = (code = 0) => {
    log('exit')
    try {
      server?.close()
      unlinkSync(sock)
    } catch {}
    process.exit(code)
  }
  const checkRetire = () => {
    if (retiring && !children.size) quit()
  }
  const send = (s, o) => {
    if (s && !s.destroyed && s.writable) s.write(JSON.stringify(o) + '\n')
  }

  const closeChild = (c, termMs = 5000) => {
    if (c.closing) return
    c.closing = true
    try {
      c.proc.stdin.end()
    } catch {}
    c.timer = setTimeout(() => {
      if (c.exited) return
      c.proc.kill('SIGTERM')
      c.timer = setTimeout(() => {
        if (!c.exited) c.proc.kill('SIGKILL')
      }, termMs)
    }, termMs)
  }

  const detach = (c) => {
    if (c.client) {
      const s = c.client
      c.client = null
      c.since = Date.now()
      s.destroy()
    }
  }

  const startChild = (m) => {
    const proc = spawn(piBin, Array.isArray(m.args) ? m.args.map(String) : [], {
      cwd: m.cwd,
      env: m.env && typeof m.env === 'object' ? m.env : process.env,
      stdio: 'pipe',
    })
    const c = {
      id: `c${nextId++}`,
      proc,
      pid: proc.pid,
      meta: m.meta ?? {},
      buffer: [],
      running: false,
      client: null,
      since: Date.now(),
      exited: false,
      closing: false,
    }
    children.set(c.id, c)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on(
      'data',
      lines((l) => {
        const msg = parse(l)
        if (msg) {
          if (msg.type === 'agent_start') c.running = true
          else if (msg.type === 'agent_settled') c.running = false
          c.buffer = compact(c.buffer, msg)
        }
        if (c.client) c.client.write(l + '\n')
      }),
    )
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (text) => send(c.client, { type: H, op: 'stderr', text }))
    proc.stdin.on('error', () => {})
    proc.on('error', (e) => {
      log(`child ${c.id} error ${e.message}`)
    })
    proc.on('close', (code, signal) => {
      c.exited = true
      clearTimeout(c.timer)
      children.delete(c.id)
      log(`child ${c.id} exit ${code} ${signal}`)
      if (c.client) {
        send(c.client, { type: H, op: 'exit', code, signal })
        c.client.end()
      }
      c.client = null
      if (!children.size) idleSince = Date.now()
      checkRetire()
    })
    log(`spawn ${c.id} pid ${c.pid}`)
    return c
  }

  const relay = (s, c, owner) => {
    c.client = s
    c.owner = Number.isInteger(owner) ? owner : undefined
    s.on('close', () => {
      if (c.client === s) {
        c.client = null
        c.since = Date.now()
      }
    })
    return (l) => {
      const msg = parse(l)
      if (msg?.type === H) {
        if (msg.op === 'meta') c.meta = msg.meta ?? {}
        else if (msg.op === 'close') closeChild(c, Number(msg.termMs) || 5000)
        else if (msg.op === 'kill') {
          try {
            c.proc.kill(msg.signal || 'SIGTERM')
          } catch {}
        }
        return
      }
      if (msg?.type === 'extension_ui_response') c.buffer = compact(c.buffer, msg)
      if (!c.proc.stdin.destroyed && c.proc.stdin.writable) c.proc.stdin.write(l + '\n')
    }
  }

  const onConnection = (s) => {
    clients.add(s)
    s.setEncoding('utf8')
    s.on('error', () => {})
    s.on('close', () => {
      clients.delete(s)
      if (!clients.size && !children.size) idleSince = Date.now()
    })
    let handler = null
    s.on(
      'data',
      lines((l) => {
        if (handler) return handler(l)
        const m = parse(l)
        if (m?.type !== H) return s.destroy()
        if (m.op === 'hello') {
          send(s, {
            type: H,
            op: 'hello',
            proto: 1,
            version,
            children: [...children.values()].map((c) => ({
              id: c.id,
              pid: c.pid,
              meta: c.meta,
              running: c.running,
              owner: c.client ? c.owner : undefined,
            })),
          })
          handler = (x) => {
            if (parse(x)?.op === 'retire') {
              retiring = true
              log('retire')
              checkRetire()
            }
          }
        } else if (m.op === 'spawn') {
          const c = startChild(m)
          send(s, { type: H, op: 'spawned', id: c.id, pid: c.pid })
          handler = relay(s, c, m.owner)
        } else if (m.op === 'attach') {
          const c = children.get(m.id)
          if (!c) {
            send(s, { type: H, op: 'error', message: `unknown child ${m.id}` })
            return s.end()
          }
          detach(c)
          send(s, { type: H, op: 'attached', id: c.id, pid: c.pid })
          for (const b of c.buffer) s.write(JSON.stringify(b) + '\n')
          handler = relay(s, c, m.owner)
        } else s.destroy()
      }),
    )
  }

  const tick = () => {
    const now = Date.now()
    for (const c of children.values())
      if (!c.client && !c.running && !c.closing && now - c.since >= orphanMs) {
        log(`reap ${c.id}`)
        closeChild(c, 2000)
      }
    if (!children.size && !clients.size && now - idleSince >= idleExitMs) quit()
  }

  const listen = () => {
    server = net.createServer(onConnection)
    server.on('error', (e) => {
      log(`server error ${e.message}`)
      process.exit(1)
    })
    const um = process.umask(0o177)
    server.listen(sock, () => {
      process.umask(um)
      chmodSync(sock, 0o600)
      log(`listening ${sock} version ${version}`)
      setInterval(tick, Math.max(50, Math.min(orphanMs, idleExitMs) / 2)).unref()
    })
  }

  process.on('SIGTERM', () => quit())
  try {
    const m = statSync(dirname(sock)).mode
    if (m & 0o022) {
      log(`socket dir ${dirname(sock)} is group/world-writable`)
      process.exit(1)
    }
  } catch (e) {
    log(`socket dir: ${e.message}`)
    process.exit(1)
  }
  let exists = false
  try {
    statSync(sock)
    exists = true
  } catch {}
  if (!exists) return listen()
  const probe = net.connect(sock)
  probe.on('connect', () => {
    log('another host is alive')
    probe.destroy()
    process.exit(0)
  })
  probe.on('error', () => {
    try {
      unlinkSync(sock)
    } catch {}
    listen()
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
