import { icons } from '@iconify-json/lucide'

/** Every valid lucide icon name, aliases included. */
const LUCIDE: Set<string> = new Set([...Object.keys(icons.icons), ...Object.keys(icons.aliases ?? {})])

export const isLucide = (n: unknown): n is string => typeof n === 'string' && LUCIDE.has(n)

/** Lenient parse of a model-written icon name; undefined when it isn't a lucide icon. */
export const normIcon = (raw: string): string | undefined => {
  const n = raw
    .trim()
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/^(i-lucide-|lucide:)/, '')
    .replace(/\.+$/, '')
    .trim()
    .replace(/[\s_]+/g, '-')
  return isLucide(n) ? n : undefined
}
