import { vi } from 'vitest'

// Tests must never run the owner's real git/gpg/ssh (signing prompts, global config); use tests/fake-git.ts.
const guard = vi.hoisted(() => async (importOriginal: () => Promise<Record<string, any>>) => {
  const { basename } = await import('node:path')
  const { promisify } = await import('node:util')
  const BLOCKED = new Set(['git', 'git-creds-check', 'gpg', 'ssh'])
  const guarded = (cmd: unknown, shell = false) => {
    const first = shell ? (String(cmd).trim().split(/\s+/)[0] ?? '') : String(cmd)
    if (BLOCKED.has(basename(first))) throw new Error(`tests must not spawn ${basename(first)}; use tests/fake-git.ts`)
  }
  const cp = await importOriginal()
  const wrap = (name: string, shell = false) => {
    const orig = cp[name]
    const fn = (cmd: unknown, ...args: unknown[]) => (guarded(cmd, shell), orig(cmd, ...args))
    const custom = orig[promisify.custom]
    if (custom)
      Object.defineProperty(fn, promisify.custom, {
        value: (cmd: unknown, ...args: unknown[]) => (guarded(cmd, shell), custom(cmd, ...args)),
      })
    return fn
  }
  return {
    ...cp,
    execFile: wrap('execFile'),
    execFileSync: wrap('execFileSync'),
    spawn: wrap('spawn'),
    spawnSync: wrap('spawnSync'),
    exec: wrap('exec', true),
    execSync: wrap('execSync', true),
  }
})
vi.mock('node:child_process', guard)
vi.mock('child_process', guard)
