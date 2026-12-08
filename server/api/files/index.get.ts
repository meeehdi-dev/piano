import { Effect } from 'effect'
import { crossSite, readText, resolveFile } from '../../utils/files'

export default defineEventHandler(async (event) => {
  // Reads only same-origin fetches, so another site can't pull files through the browser.
  if (crossSite(getHeader(event, 'sec-fetch-site'))) throw createError({ statusCode: 403, message: 'Cross-site read' })
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'X-Content-Type-Options', 'nosniff')
  const q = getQuery(event)
  return await run(resolveFile(q.path, q.cwd).pipe(Effect.flatMap((real) => readText(real))), event)
})
