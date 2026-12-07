import { listDirs } from '../../utils/dirs'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const q = getQuery(event)
  return await run(listDirs(q.path, { hidden: q.hidden === '1' }), event)
})
