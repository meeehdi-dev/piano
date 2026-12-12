import { Projects } from '../../services/Projects'

// [id] = encodeURIComponent(project path). Removes piano's row only; the folder is left alone.
export default defineEventHandler(async (event) => {
  const path = getRouterParam(event, 'id', { decode: true }) ?? ''
  return await run(
    Projects.use((p) => p.remove(path)),
    event,
  )
})
