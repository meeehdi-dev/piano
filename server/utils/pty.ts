import { chmodSync } from 'node:fs'
import { createRequire } from 'node:module'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { childEnv } from '../services/Pi'

/** The login shell of the user record, with piano's runtime variables removed. */
export const shellLaunch = (base: NodeJS.ProcessEnv = process.env, shell = userInfo().shell ?? '/bin/zsh') => {
  const env: NodeJS.ProcessEnv = { ...childEnv(base), SHELL: shell, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = 'en_US.UTF-8' // the parent process may set no locale
  return { file: shell, args: ['-l'], env }
}

let lib: typeof import('node-pty') | undefined
/** Loaded at run time from the repo's node_modules, so the native addon stays out of the Nitro bundle. */
const loadPty = () => {
  if (lib) return lib
  const require = createRequire(join(process.cwd(), 'package.json'))
  const root = dirname(require.resolve('node-pty/package.json'))
  // node-pty 1.1.0 ships spawn-helper without the execute bit.
  chmodSync(join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'), 0o755)
  return (lib = require('node-pty') as typeof import('node-pty'))
}

export const spawnShell = (cwd: string, cols: number, rows: number) => {
  const { file, args, env } = shellLaunch()
  return loadPty().spawn(file, args, { name: env.TERM, cwd, cols, rows, env })
}
