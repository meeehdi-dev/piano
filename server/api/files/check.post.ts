import { checkFiles } from '../../utils/files'

export default defineEventHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  const body = await readBody<{ cwd?: unknown; paths?: unknown }>(event)
  const { cwd, paths } = body ?? {}
  if (
    !Array.isArray(paths) ||
    paths.some((p) => typeof p !== 'string') ||
    (cwd !== undefined && typeof cwd !== 'string')
  )
    throw createError({ statusCode: 400, message: 'Invalid body' })
  return { exists: await run(checkFiles(paths, cwd), event) }
})
