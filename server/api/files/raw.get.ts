import { createReadStream, statSync } from 'node:fs'
import { crossSite, parseRange, resolveFile } from '../../utils/files'
import { mediaOf } from '../../../shared/utils/media'

// Streams a previewable asset (image, video, audio, pdf) inline, with Range support so video can seek (Safari requires it).
export default defineEventHandler(async (event) => {
  if (crossSite(getHeader(event, 'sec-fetch-site'))) throw createError({ statusCode: 403, message: 'Cross-site read' })
  const q = getQuery(event)
  const real = await run(resolveFile(q.path, q.cwd), event)
  const media = mediaOf(real)
  if (!media) throw createError({ statusCode: 415, message: 'Not a previewable file' })
  const { size } = statSync(real)
  setHeaders(event, {
    'Content-Type': media.type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  })
  const range = parseRange(getHeader(event, 'range'), size)
  if (range === 'bad') {
    setHeader(event, 'Content-Range', `bytes */${size}`)
    throw createError({ statusCode: 416, message: 'Range not satisfiable' })
  }
  if (range) {
    setResponseStatus(event, 206)
    setHeaders(event, {
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Length': String(range.end - range.start + 1),
    })
    return sendStream(event, createReadStream(real, range))
  }
  setHeader(event, 'Content-Length', size)
  return sendStream(event, createReadStream(real))
})
