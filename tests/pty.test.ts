import { describe, expect, it } from 'vitest'
import { shellLaunch } from '../server/utils/pty'

const SHELL = '/opt/homebrew/bin/fish'
const env = (base: NodeJS.ProcessEnv) => shellLaunch(base, SHELL).env

describe('shellLaunch', () => {
  it('starts the user shell as a login shell', () => {
    const { file, args } = shellLaunch({}, SHELL)
    expect(file).toBe('/opt/homebrew/bin/fish')
    expect(args).toEqual(['-l'])
  })

  it('drops piano runtime variables and sets the terminal ones', () => {
    const base = { HOME: '/Users/x', HERDR_PANE_ID: '1', OSC7577_TOKEN: 's', NUXT_X: '1', NITRO_Y: '1' }
    const more = { NODE_ENV: 'production', PORT: '3000', HOST: '127.0.0.1', SHELL: '/bin/sh', TERM: 'dumb' }
    expect(env({ ...base, ...more })).toEqual({
      HOME: '/Users/x',
      SHELL,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      LANG: 'en_US.UTF-8',
    })
  })

  it.each(['LANG', 'LC_ALL', 'LC_CTYPE'])('adds no LANG when %s is set', (name) => {
    const e = env({ [name]: 'de_DE.UTF-8' })
    expect(e[name]).toBe('de_DE.UTF-8')
    expect(e.LANG).toBe(name === 'LANG' ? 'de_DE.UTF-8' : undefined)
  })
})
