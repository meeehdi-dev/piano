import { Projects } from '../../services/Projects'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(
    Projects.use((p) => p.list()),
    event,
  )
})
