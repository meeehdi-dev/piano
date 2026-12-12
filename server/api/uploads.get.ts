import { Effect } from 'effect'
import { fileHeaders, openUpload, resolveUpload, uploadRoots } from '../utils/uploads'

export default defineEventHandler(async (event) => {
  const { path, check } = getQuery(event)
  const roots = await uploadRoots()
  if (check === '1') {
    setHeader(event, 'Cache-Control', 'no-store')
    return {
      exists: await Effect.runPromise(
        resolveUpload(path, roots).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      ),
    }
  }
  const file = await run(resolveUpload(path, roots), event)
  setHeaders(event, fileHeaders(file))
  return sendStream(event, openUpload(file))
})
