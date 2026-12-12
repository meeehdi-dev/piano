import { Agents } from '../../services/Agents'
import { crossSite } from '../../utils/files'

// The AGENTS.md the editor shows for a folder. Same-origin reads only, like the file viewer.
export default defineEventHandler(async (event) => {
  if (crossSite(getHeader(event, 'sec-fetch-site'))) throw createError({ statusCode: 403, message: 'Cross-site read' })
  setHeader(event, 'Cache-Control', 'no-store')
  const q = getQuery(event)
  return {
    text: await run(
      Agents.use((a) => a.instructionsAt(q.cwd, q.agent)),
      event,
    ),
  }
})
