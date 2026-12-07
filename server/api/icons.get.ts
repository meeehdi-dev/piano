import { icons } from '@iconify-json/lucide'

const names = Object.keys(icons.icons).sort()

export default defineEventHandler((event) => {
  setHeader(event, 'Cache-Control', 'private, max-age=86400')
  return names
})
