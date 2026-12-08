import { saveUpload } from '../utils/uploads'

// Streams the raw request to disk; never readRawBody (no size cap, no buffering).
export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(saveUpload(getQuery(event).name, event.node.req), event)
})
