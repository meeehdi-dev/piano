export type MediaKind = 'image' | 'video' | 'audio' | 'pdf'

// Only types a browser shows inertly; svg/html are left out because they can run script in a new tab.
const MEDIA: Record<string, [string, MediaKind]> = {
  png: ['image/png', 'image'],
  jpg: ['image/jpeg', 'image'],
  jpeg: ['image/jpeg', 'image'],
  gif: ['image/gif', 'image'],
  webp: ['image/webp', 'image'],
  avif: ['image/avif', 'image'],
  bmp: ['image/bmp', 'image'],
  ico: ['image/x-icon', 'image'],
  mp4: ['video/mp4', 'video'],
  m4v: ['video/mp4', 'video'],
  mov: ['video/quicktime', 'video'],
  webm: ['video/webm', 'video'],
  mp3: ['audio/mpeg', 'audio'],
  m4a: ['audio/mp4', 'audio'],
  wav: ['audio/wav', 'audio'],
  ogg: ['audio/ogg', 'audio'],
  flac: ['audio/flac', 'audio'],
  pdf: ['application/pdf', 'pdf'],
}

/** Content type and preview kind for a previewable asset, by extension. */
export const mediaOf = (path: string): { type: string; kind: MediaKind } | null => {
  const m = MEDIA[path.split('/').pop()?.split('.').pop()?.toLowerCase() ?? '']
  return m && /\.[^/]+$/.test(path) ? { type: m[0], kind: m[1] } : null
}

/** URL streaming a previewable file inline (server/api/files/raw.get.ts). */
export const rawFileUrl = (path: string, cwd?: string) =>
  '/api/files/raw?' + new URLSearchParams({ path, ...(cwd ? { cwd } : {}) })
